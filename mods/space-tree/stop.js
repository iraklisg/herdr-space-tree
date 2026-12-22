// Stops one Claude Code subagent. Claude Code has no command or API for that in a running
// session, so this types into its terminal as you would: /tasks, pick the subagent by
// name, x. Every key follows a look at the screen, and anything unexpected ends it there.
// This reads Claude Code's screen, not a documented format: a new version may break it,
// and then nothing is stopped.

import { exec, hc, notify } from "herdr";

// Where the right-click menu leaves a subagent to stop (shared state).
export const STOP_REQUEST = "space-tree.stop";

const busy = new Set(); // terminals being typed into

const RULE = /^─{10,}/; // the lines around the prompt
const PANEL = /^▔{10,}/; // the line over the /tasks panel
const ROW = /^\s*(❯)?\s*●\s+(.*?)\s{2,}running\b/; // a running subagent in its list

// The prompt's text, or null when it isn't on screen (a question is up, say) or when a
// subagent's own view is open, where typing would message it.
export function prompt(lines) {
  if (lines.some(l => /^\s*❯?\s*◯ main\b/.test(l))) return null;
  for (let i = lines.length - 1; i > 0; i--) {
    if (lines[i].startsWith("❯") && RULE.test(lines[i - 1])) return lines[i].slice(1).trim();
  }
  return null;
}

// The /tasks panel's lines, or null when it isn't open.
export function panel(lines) {
  const top = lines.findLastIndex(l => PANEL.test(l));
  const under = top < 0 ? [] : lines.slice(top + 1);
  return under.some(l => l.includes("esc to close")) ? under : null;
}

// A long name is cut with "…" on screen.
export const same = (shown, name) => shown === name || (shown.endsWith("…") && name.startsWith(shown.slice(0, -1)));

// What to do in the panel to stop `name`: { key } to press next, or { error }.
export function step(shown, name) {
  const rows = shown.map((line, at) => ({ at, m: ROW.exec(line) })).filter(r => r.m);
  if (!rows.length) {
    // With one task, /tasks opens straight on it: its name on top.
    const title = shown.find(l => l.trim())?.trim() ?? "";
    return same(title, name) && shown.some(l => l.includes("x to stop")) ? { key: "x" }
      : { error: "It isn't in Claude Code's list of running tasks." };
  }
  const found = rows.filter(r => same(r.m[2], name));
  if (found.length > 1) return { error: "Several subagents have this name. Stop it from /tasks." };
  if (!found.length) return { error: "It isn't in Claude Code's list of running tasks." };
  const cursor = shown.findIndex(l => /^\s*❯/.test(l));
  if (cursor < 0) return { error: "Couldn't find the selection in Claude Code's list." };
  if (cursor === found[0].at) return { key: "x" };
  return { key: cursor < found[0].at ? "down" : "up" };
}

const read = async terminal => {
  const got = await hc(["read", terminal]);
  return got.code === 0 ? got.stdout.replace(/\u00a0/g, " ").split("\n") : [];
};
const press = async (terminal, ...keys) => {
  await hc(["keys", terminal, ...keys]);
  await exec("sleep", ["0.7"]);
};

async function stop(terminal, name) {
  const before = prompt(await read(terminal));
  if (before === null) return "Its terminal isn't at the prompt: answer what it asks, or leave the subagent's view.";
  await press(terminal, "/", "t", "a", "s", "k", "s");
  // Anything else on the line was yours: take the typing back.
  if (prompt(await read(terminal)) !== "/tasks") {
    await press(terminal, ...Array(6).fill("backspace"));
    return "There's text at its prompt. Send or clear it, then try again.";
  }
  await press(terminal, "enter");
  let error = "Couldn't move to it in Claude Code's list.";
  for (let i = 0; i < 20; i++) {
    const shown = panel(await read(terminal));
    if (!shown) return "Claude Code's task list didn't open.";
    const next = step(shown, name);
    if (next.error) { error = next.error; break; }
    await press(terminal, next.key);
    if (next.key === "x") { error = null; break; }
  }
  // Only with the panel still up: elsewhere esc would interrupt the agent.
  if (panel(await read(terminal))) await press(terminal, "esc");
  return error;
}

// Says why in a notification when it couldn't.
export async function stopSubagent(terminal, name) {
  if (busy.has(terminal)) return;
  busy.add(terminal);
  try {
    const error = await stop(terminal, name);
    if (error) notify({ title: `Couldn't stop “${name}”`, body: error, level: "warning" });
  } catch (e) {
    notify({ title: `Couldn't stop “${name}”`, body: String(e), level: "error" });
  } finally {
    busy.delete(terminal);
  }
}
