// Claude Code's own subagents (its Agent tool) run inside its process, not in terminals,
// so the core can't see them. Claude Code writes each one's thread to
// ~/.claude/projects/<cwd>/<session>/subagents/agent-<id>.jsonl, with agent-<id>.meta.json
// beside it (description, type, finished), and ~/.claude/sessions/<pid>.json names a
// process's session. These are Claude Code's own files, not a documented format: when
// they change, the tree shows no subagents and nothing else breaks. This computer only.
//
// The same session's thread (~/.claude/projects/<cwd>/<session>.jsonl) records where
// its shell is on each entry ("cwd"). When that's in another git checkout than the one
// Claude Code started in (a worktree, another repo), the agent's row says where. Only a
// `cd` moves it: work through `git -C` or absolute paths leaves no trace, and shows nothing.

import { agents, exec, hc, home, readTextFile } from "herdr";
import { repoName } from "./spaces.js";

// Claude Code's folder for a working directory: every character but a letter or digit is "-".
const slug = cwd => cwd.replace(/[^A-Za-z0-9]/g, "-");
const POLL = 2000;
// How much of a thread's end to read for its latest "cwd": entries are small, tool results not.
const TAILS = [65536, 1048576];
// A "cwd" key of the entry itself, not one quoted inside a tool's output (that one is escaped).
const CWD = /(?<!\\)"cwd":"((?:[^"\\]|\\.)*)"/g;
// While the shell stays put, its branch is asked again this often (a checkout moves it).
const BRANCH_AGAIN = 10000;
// A subagent has ended when it finished or you stopped it (Esc, or stopping its task).
export const ended = meta => Boolean(meta?.finished || meta?.stoppedByUser);
// One its parent stopped (TaskStop) is marked neither way: only its thread says so, by
// ending on this note. It can be resumed, so that's asked again each time.
export const INTERRUPTED = "[Request interrupted by user";

// Whether a thread's latest message is that note.
async function interrupted(file) {
  const got = await exec("tail", ["-c", String(TAILS[0]), file]);
  if (got.code !== 0) return false;
  for (const line of got.stdout.split("\n").reverse()) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry.type !== "user" && entry.type !== "assistant") continue;
    const content = entry.message?.content;
    const text = typeof content === "string" ? content : content?.[0]?.text;
    return entry.type === "user" && Boolean(text?.startsWith(INTERRUPTED));
  }
  return false;
}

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
    this.away = new Map(); // terminal address -> { cwd, at, where: { repo, branch, path } | null }
    this.done = new Set(); // meta files already finished: never read again
    this.busy = false;
    cx.timer.every(POLL, cx => this.tick(cx));
    this.tick(cx);
  }

  of(address) {
    return this.running.get(address) ?? [];
  }

  // Where the agent works, when it isn't the checkout it started in: { repo, branch, path },
  // `repo` null when it's another worktree of the same one.
  elsewhere(address) {
    return this.away.get(address)?.where ?? null;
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
    for (const address of [...this.away.keys()]) if (!live.has(address)) { this.away.delete(address); changed = true; }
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
    const project = `${home()}/.claude/projects/${slug(session.cwd)}`;
    await this.locate(address, session, `${project}/${session.sessionId}.jsonl`);
    const dir = `${project}/${session.sessionId}/subagents`;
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
      const file = `${dir}/agent-${m[1]}.jsonl`;
      if (await interrupted(file)) continue;
      running.push({
        id: m[1],
        description: meta.description || meta.agentType || "Subagent",
        type: meta.agentType ?? null,
        file,
        meta: path,
      });
    }
    this.running.set(address, running);
  }

  // Where the session's shell is now, and the checkout that holds it (git asked on a
  // move, and again now and then for its branch).
  async locate(address, session, thread) {
    let cwd = null;
    for (const bytes of TAILS) {
      const got = await exec("tail", ["-c", String(bytes), thread]);
      if (got.code !== 0) break;
      const last = [...got.stdout.matchAll(CWD)].at(-1);
      if (last) {
        try { cwd = JSON.parse(`"${last[1]}"`); } catch {}
        break;
      }
    }
    const now = Date.now();
    if (!cwd || cwd === session.cwd) { this.away.set(address, { cwd, at: now, where: null }); return; }
    const known = this.away.get(address);
    if (known?.cwd === cwd && now - known.at < BRANCH_AGAIN) return;
    this.away.set(address, { cwd, at: now, where: await checkoutOf(cwd, session.cwd) });
  }
}

const ask = (dir, args) => exec("git", args, { cwd: dir })
  .then(r => r.code === 0 ? r.stdout.replace(/\n$/, "") : null, () => null);
const top = dir => ask(dir, ["rev-parse", "--path-format=absolute", "--show-toplevel"]);
const common = dir => ask(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);

// The git checkout holding `cwd`, unless it's the one `start` is in (or `cwd` is in none).
async function checkoutOf(cwd, start) {
  const [here, repo, there, theirs, head] = await Promise.all([
    top(cwd), common(cwd), top(start), common(start), ask(cwd, ["symbolic-ref", "-q", "--short", "HEAD"]),
  ]);
  if (!here || !repo || here === there) return null;
  return { repo: repo === theirs ? null : repoName(repo), branch: head ?? "detached", path: here };
}
