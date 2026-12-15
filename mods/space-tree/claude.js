// Claude Code's own subagents (its Agent tool) run inside its process, not in terminals,
// so the core can't see them. Claude Code writes each one's thread to
// ~/.claude/projects/<cwd>/<session>/subagents/agent-<id>.jsonl, with agent-<id>.meta.json
// beside it (description, type, finished), and ~/.claude/sessions/<pid>.json names a
// process's session. These are Claude Code's own files, not a documented format: when
// they change, the tree shows no subagents and nothing else breaks. This computer only.

import { agents, exec, hc, home, readTextFile } from "herdr";

// Claude Code's folder for a working directory: every character but a letter or digit is "-".
const slug = cwd => cwd.replace(/[^A-Za-z0-9]/g, "-");
const POLL = 2000;
// A subagent has ended when it finished or you stopped it (Esc, or stopping its task).
export const ended = meta => Boolean(meta?.finished || meta?.stoppedByUser);

async function readJson(path) {
  try {
    const text = await readTextFile(path);
    return text ? JSON.parse(text) : null;
  } catch { return null; }
}

export class ClaudeSubagents {
  constructor(cx) {
    this.pids = new Map(); // terminal address -> Claude Code's pid, or null when none was found
    this.running = new Map(); // terminal address -> [{ id, description, type, file }]
    this.done = new Set(); // meta files already finished: never read again
    this.busy = false;
    cx.timer.every(POLL, cx => this.tick(cx));
    this.tick(cx);
  }

  of(address) {
    return this.running.get(address) ?? [];
  }

  // Looks only at Claude Code agents that work or still have subagents running
  // (a background subagent can outlive its parent's turn).
  tick(cx) {
    if (this.busy) return;
    const list = agents().filter(a => a.app === "claude-code" && !a.address.includes("/"));
    const live = new Set(list.map(a => a.address));
    let changed = false;
    for (const address of [...this.running.keys()]) if (!live.has(address)) { this.running.delete(address); changed = true; }
    for (const address of [...this.pids.keys()]) if (!live.has(address)) this.pids.delete(address);
    if (changed) cx.notify();
    const due = list.filter(a => a.status === "working" || this.of(a.address).length > 0 || !this.pids.has(a.address));
    if (!due.length) return;
    this.busy = true;
    cx.spawn(async cx => {
      try {
        for (const a of due) await this.scan(a.address);
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  // The terminal's own process, or a child of its shell, that has a Claude Code session file.
  async pid(address) {
    if (this.pids.has(address)) return this.pids.get(address);
    let found = null;
    try {
      const got = await hc(["get", address, "--json"]);
      const pid = got.code === 0 ? JSON.parse(got.stdout).pid : null;
      if (pid) {
        const kids = await exec("pgrep", ["-P", String(pid)]);
        const candidates = [pid, ...(kids.code === 0 ? kids.stdout.split(/\s+/).filter(Boolean) : [])];
        for (const c of candidates) {
          if (await readJson(`${home()}/.claude/sessions/${c}.json`)) { found = String(c); break; }
        }
      }
    } catch {}
    this.pids.set(address, found);
    return found;
  }

  async scan(address) {
    const pid = await this.pid(address);
    if (!pid) return;
    // Read each time: /clear starts a new session in the same process.
    const session = await readJson(`${home()}/.claude/sessions/${pid}.json`);
    if (!session?.sessionId || !session.cwd) { this.pids.delete(address); return; }
    const dir = `${home()}/.claude/projects/${slug(session.cwd)}/${session.sessionId}/subagents`;
    const ls = await exec("ls", ["-1", dir]);
    if (ls.code !== 0) { this.running.set(address, []); return; }
    const running = [];
    for (const name of ls.stdout.split("\n")) {
      const m = /^agent-(.+)\.meta\.json$/.exec(name);
      if (!m) continue;
      const path = `${dir}/${name}`;
      if (this.done.has(path)) continue;
      const meta = await readJson(path);
      if (!meta) continue;
      if (ended(meta)) { this.done.add(path); continue; }
      running.push({
        id: m[1],
        description: meta.description || meta.agentType || "Subagent",
        type: meta.agentType ?? null,
        file: `${dir}/agent-${m[1]}.jsonl`,
        meta: path,
      });
    }
    this.running.set(address, running);
  }
}
