import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, hc, run, shared, setShared, setAgentOrder, window, layoutOptions, openOverlay } from "herdr";
import { cardHeader, cardSlice } from "./card.js";
import { STOP_REQUEST, stopSubagent } from "./stop.js";

const rank = { blocked: 4, done: 3, working: 2, idle: 1 };
export const urgency = status => rank[status] ?? 0;
const sections = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };
export const groupedBySpace = () => shared("agents.sort") === "grouped";

// Keep the same title rules as the shipped Agents list.
const clean = s => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function labelsFor(list) {
  const leads = new Map();
  for (const pane of panes()) {
    if (!pane.terminal) continue;
    const lead = leads.get(pane.tab);
    if (!lead || (!lead.program?.agent && (pane.program?.agent || (!lead.focused && pane.focused)))) leads.set(pane.tab, pane);
  }
  const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
  const counts = new Map();
  for (const a of list) counts.set(a.tab, (counts.get(a.tab) ?? 0) + 1);
  const labels = new Map();
  const seen = new Map();
  for (const a of list) {
    const tab = tabs.get(a.tab);
    const many = counts.get(a.tab) > 1;
    const lead = many ? a : leads.get(a.tab);
    const program = lead?.program?.name;
    const live = clean(lead?.title);
    const path = /^[~/]|^[A-Za-z]:\\/.test((lead?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
    const telling = live && live !== (lead?.terminal ?? lead?.address) && live !== program && !path && !live.includes("@") && live.toLowerCase() !== lead?.program?.key;
    const label = tab ? ((tab.name === program || !tab.named || many) && telling ? live : tab.name) : a.title || a.program?.name || "";
    const detail = /^\d+$/.test(label) ? null : label;
    const key = JSON.stringify([a.space_name, detail]);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    labels.set(a.address, { label, detail, key });
  }
  for (const entry of labels.values()) {
    if (entry.detail === null && seen.get(entry.key) > 1) entry.detail = entry.label;
  }
  return labels;
}

// Tree lines. A row `place.lines.length` levels under a root whose icon centers at `place.c0`:
// level j's line runs under the icon centered at c0 + STEP * j. "│" passes by, "├" and "└" turn
// to the row's icon; a first child's turn reaches up to its parent's icon.
const STEP = 16;
const LINE = 1.5;
export const iconLeft = (place, size) => place.c0 + STEP * place.lines.length - size / 2;

export function treeLines(t, place, h, size) {
  const end = iconLeft(place, size) - 3;
  const depth = place.lines.length - 1;
  return place.lines.flatMap((line, j) => {
    const x = place.c0 + STEP * j - LINE / 2;
    const out = [];
    if (line === "│" || line === "├") out.push(div().absolute().left(x).top(0).bottom(0).border_l(LINE).border_color(t.input));
    if (line === "├" || line === "└") out.push(div().absolute().left(x).w(end - x).top(j === depth && place.first ? -place.reach : 0).bottom(h / 2)
      .border_l(LINE).border_b(LINE).rounded_bl(6).border_color(t.input));
    return out;
  });
}

// Where an agent's subagents and helpers go: a level under it.
const under = (place, last, branch, first) => ({ c0: place.c0, reach: place.below ?? 4, first,
  lines: [...place.lines.slice(0, -1).concat(place.lines.length ? [last ? "" : "│"] : []), ...branch] });

function age(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : image(program.icon).size(size).flex_none();
}

export function mark(t, status, compact = false) {
  if (status === "blocked") return h_flex().h(18).px(compact ? 4 : 6).flex_none().items_center().justify_center().rounded(5)
    .bg(t.blocked + "26").text_color(t.blocked).text_size(10.5).font_semibold().child(compact ? "!" : "Needs you");
  const slot = h_flex().w(14).flex_none().items_center().justify_center();
  if (status === "working") return slot.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900));
  const dot = div().size(7).rounded_full();
  if (status === "idle") return slot.child(dot.border(1.5).border_color(t.idle ?? t.dim));
  return status === "done" ? slot.child(dot.bg(t.done)) : slot;
}

// Agent address -> helpers folded (true) or shown (false), as the person last chose. Read fresh
// each time: several copies of this mod share the store, and none may write over another's click.
function helperChoices() {
  try {
    const value = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
const saveHelperChoices = choices => localStorage.setItem("helpers.folded", JSON.stringify(choices));

// How a new agent's subagents start: the header button's last choice, else the layout's
// "Helpers" option.
export function subagentsFoldedByDefault() {
  const own = localStorage.getItem("helpers.default");
  return own === null ? layoutOptions().helpers === "folded" : own === "folded";
}

export class AgentList {
  constructor(cx, persist) {
    this.persist = persist;
    this.idleOpen = localStorage.getItem("idle.open") === "true";
    this.folded = new Set();
    this.pendingPins = new Map();
    this.writingPins = new Set();
    this.restoringPins = new Set();
    try { this.changed = JSON.parse(localStorage.getItem("agents.changed") ?? "{}"); }
    catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};

    if (persist) cx.timer.every(30000, cx => { if (window()?.visible && agents().length) cx.notify(); });
  }

  // Folds (or unfolds) every agent's subagents, and makes it the default for new agents.
  // Each agent's own chevron still works after this.
  foldAll(fold) {
    if (!this.persist) return;
    const choices = helperChoices();
    for (const a of agents()) choices[a.address] = fold;
    saveHelperChoices(choices);
    localStorage.setItem("helpers.default", fold ? "folded" : "show");
  }

  restorePins(all) {
    const stored = localStorage.getItem("agents.pendingPins");
    if (!stored) return;
    let pins;
    try { pins = JSON.parse(stored); } catch { return; }
    if (!Array.isArray(pins) || !pins.length) return;

    const live = new Map(all.filter(terminal => terminal.state === "live").map(terminal => [terminal.address, terminal]));
    // The core's label is the confirmation, even if the write was sent earlier.
    const pending = pins.filter(address => {
      if (typeof address !== "string" || !address) return false;
      const terminal = live.get(address);
      if (!terminal || terminal.labels?.["herdr.pinned"]) {
        this.restoringPins.delete(address);
        return !terminal;
      }
      if (!this.restoringPins.has(address)) {
        this.restoringPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length !== pins.length) localStorage.setItem("agents.pendingPins", JSON.stringify(pending));
  }

  togglePin(agent, cx) {
    const request = this.pendingPins.get(agent.address);
    this.writePin(agent.address, !(request?.visible ? request.pinned : agent.pinned), cx);
  }

  writePin(address, pinned, cx) {
    const request = { pinned, accepted: false, visible: true };
    this.pendingPins.set(address, request);
    this.hovered = null;
    cx.notify();
    // The feedback can expire while an older request still holds up this one.
    cx.timer.after(4000, cx => {
      if (this.pendingPins.get(address) !== request) return;
      request.visible = false;
      if (request.accepted) this.pendingPins.delete(address);
      cx.notify();
    });

    // Use the same core label as terminal.pin, with a result we can check.
    // Serialize clicks on one row so a slow pin cannot overwrite a newer unpin.
    if (this.writingPins.has(address)) return;
    this.writingPins.add(address);
    cx.spawn(async cx => {
      try {
        for (let next = this.pendingPins.get(address); next; next = this.pendingPins.get(address)) {
          let accepted = false;
          try {
            const result = await hc(["label", address, `herdr.pinned=${next.pinned ? "1" : ""}`]);
            accepted = result.code === 0;
          } catch {}
          if (this.pendingPins.get(address) !== next) continue;
          if (accepted && next.visible) next.accepted = true;
          else this.pendingPins.delete(address);
          cx.notify();
          break;
        }
      } finally {
        this.writingPins.delete(address);
      }
    });
  }

  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const status = a.status === "done" ? "idle" : a.status;
      const previous = this.changed[a.address];
      if ((previous?.s ?? previous?.status) === status) continue;
      // First sight: the core's own time, so a fresh copy of this mod doesn't call every agent new.
      this.changed[a.address] = { s: status, at: previous ? now : a.since ?? now };
      dirty = true;
    }
    if (!dirty) return;
    const addresses = new Set(list.map(a => a.address));
    for (const [address, entry] of Object.entries(this.changed)) {
      if (!addresses.has(address) && now - entry.at > 30 * 86400000) {
        delete this.changed[address];
      }
    }
    // A fold outlives its agent only as long as the agent's age record does.
    if (this.persist) {
      const choices = helperChoices();
      const stale = Object.keys(choices).filter(a => !addresses.has(a) && !(a in this.changed));
      if (stale.length) { for (const a of stale) delete choices[a]; saveHelperChoices(choices); }
    }
    if (this.persist) localStorage.setItem("agents.changed", JSON.stringify(this.changed));
  }

  agentMenu(a) {
    openOverlay({ mod: "space-tree", kind: "popup", width: 216, height: 41, props: { menu: "agent", address: a.address, pane: a.pane } });
  }

  subagentMenu(key, address, name) {
    openOverlay({ mod: "space-tree", kind: "popup", width: 216, height: 41, props: { menu: "agent", address, sub: { key, name } } });
  }

  stop(key, address, name, cx) {
    this.stopping = key;
    cx.notify();
    cx.spawn(async cx => {
      try { await stopSubagent(address, name); }
      finally { this.stopping = null; cx.notify(); }
    });
  }

  // The menu can't do the typing itself: it closes, and its script with it. It leaves the
  // request in shared state for the sidebar, which stays.
  takeStopRequest(cx) {
    const request = shared(STOP_REQUEST);
    if (!request) return;
    setShared(STOP_REQUEST, null);
    // An old one is from a sidebar that wasn't there to take it.
    if (Date.now() - request.at < 5000) this.stop(request.key, request.address, request.name, cx);
  }

  // `place` puts the row in the space tree (see treeLines): its space goes without saying there.
  row(t, a, { label, detail }, members, now, byPriority, folded, forced, place = null) {
    const toggle = (_e, cx) => {
      cx.stop_propagation();
      saveHelperChoices({ ...helperChoices(), [a.address]: !folded });
      cx.notify();
    };
    const duration = age(now - this.changed[a.address].at);
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    const pic = appIcon(a.program, 15, t);
    const full = place === null && (byPriority || a.pinned);
    const title = detail ?? (/^\d+$/.test(label) ? a.program?.name || label : label);
    const helperStatus = members.reduce((top, kid) => urgency(kid.status) > urgency(top) ? kid.status : top, null);
    const h = full ? 42 : place === null ? 30 : 28;
    // Where it works, when it isn't the checkout it started in (see claude.js): the branch
    // of another worktree, or another repo and its branch (main and master go without saying).
    const away = this.claude?.elsewhere(a.address) ?? null;
    const awayText = away && (away.repo
      ? [away.repo, away.branch === "main" || away.branch === "master" ? "" : away.branch].filter(Boolean).join(" · ")
      : away.branch);
    const row = h_flex().id(`agent-${a.address}`).relative().h(h).pl(place === null ? 8 : iconLeft(place, 15)).pr(8).gap(7).rounded(7).flex_none().items_center()
      .when(a.focused, el => el.bg(t.selected))
      .hover(s => s.bg(t.hover)).cursor_pointer()
      .tooltip([a.space_name, detail, machine, away && `works in ${away.path} (${away.branch})`].filter(Boolean).join(" · "))
      .on_hover((over, cx) => {
        if (over) this.hovered = a.address;
        else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.agentMenu(a); })
      .when(place !== null, el => el.children(treeLines(t, place, h, 15)));
    const icon = pic && div().id(`agent-icon-${a.address}`).flex_none().child(pic)
      .when(members.length > 0 && !forced, el => el.on_click(toggle));
    const name = div().min_w(0).truncate().text_color(a.status === "idle" && !a.focused ? t.muted : t.foreground);
    const branch = away && h_flex().flex_initial().min_w(0).gap(3).items_center().text_size(11).text_color(t.dim)
      .child(svg("mods/workspace-chrome/branch.svg").size(11).flex_none())
      .child(div().min_w(0).truncate().child(awayText));
    // What follows the name: the machine, the helpers' fold, the pin or the age, the state.
    const end = [
      machine && div().flex_none().text_size(10).text_color(t.dim).child(machine),
      members.length > 0 && h_flex().id(`helper-fold-${a.address}`).gap(2).flex_none().items_center()
        .text_size(11.5).text_color(folded ? t[helperStatus] ?? t.dim : t.dim)
        .when(!forced, btn => btn.h(18).px(3).rounded(4).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(toggle).tooltip(folded ? "Show helpers" : "Hide helpers"))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11))
        .when(folded, btn => btn.child(String(members.length))),
      this.hovered === a.address
        ? div().id(`pin-${a.address}`).p(2).rounded(4).flex_none().text_color(t.dim).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip(a.pinned ? "Unpin" : "Pin to the top")
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.togglePin(a, cx);
          })
          .child(svg(`mods/workspace-chrome/${a.pinned ? "pin-off" : "pin"}.svg`).size(13))
        : div().flex_none().text_size(11.5).text_color(t.dim).child(duration),
      mark(t, a.status, byPriority && !a.pinned),
    ].filter(Boolean);
    if (!full) return row
      .when(Boolean(icon), el => el.child(icon))
      .child(h_flex().flex_1().min_w(0).items_center().gap(5)
        .child(name.max_w(200).child(title))
        .when(Boolean(branch), el => el.child(branch)))
      .children(end);
    // Two lines: what the agent is about, then the project it is for.
    const project = this.spaceList?.projectOf(a.space, a.space_name) ?? a.space_name;
    return row.items_start().pt(4)
      .when(Boolean(icon), el => el.child(h_flex().h(18).items_center().child(icon)))
      .child(v_flex().flex_1().min_w(0)
        .child(h_flex().h(18).items_center().gap(7).child(name.flex_1().child(title)).children(end))
        .child(h_flex().h(16).items_center().gap(5).text_size(12).text_color(t.muted)
          .child(div().min_w(0).truncate().font_medium().child(branch ? a.space_name : project))
          .when(Boolean(branch), el => el.child(branch))));
  }

  // A Claude Code subagent: click for its thread, over the tab like Herdr's peek.
  subagentRow(t, a, sub, place) {
    const pic = appIcon(a.program, 14, t);
    const thread = { file: sub.file, meta: sub.meta, description: sub.description, type: sub.type, address: a.address };
    const key = `${a.address}/${sub.id}`;
    return h_flex().id(`subagent-${a.address}-${sub.id}`).relative().h(26).pl(iconLeft(place, 14)).pr(8).rounded(7).flex_none().items_center()
      .hover(s => s.bg(t.hover)).cursor_pointer()
      .tooltip(sub.type ? `${sub.description} · ${sub.type}` : sub.description)
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.subagentMenu(key, a.address, sub.description); })
      .on_click(() => openOverlay({ mod: "space-tree", kind: "dialog", width: 0.7, height: 0.85, props: { thread } }))
      .children(treeLines(t, place, 26, 14))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(h_flex().flex_1().min_w(0).gap(5).items_center()
        .child(div().flex_initial().min_w(0).truncate().text_color(t.muted).child(sub.description))
        .when(Boolean(sub.type) && sub.type !== sub.description, el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(sub.type))))
      .child(this.stopping === key ? div().flex_none().text_size(11).text_color(t.dim).child("Stopping…") : mark(t, "working"));
  }

  subRow(t, parent, { terminal: k, status }, place, shown, listed, byPriority) {
    const pic = appIcon(k.program, 14, t);
    return h_flex().id(`helper-${parent}-${k.address}`).relative().h(26).pl(iconLeft(place, 14)).pr(8).rounded(7).flex_none().items_center()
      .when(k.address === shown, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
      .on_click(() => run(listed.has(k.address) ? "pane.focus" : "terminal.peek", { terminal: k.address }))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.agentMenu({ address: k.address }); })
      .children(treeLines(t, place, 26, 14))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_color(k.address === shown ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(mark(t, status, byPriority));
  }

  // An agent's rows under it, at `place` (the agent's own): Claude Code's subagents (only
  // running ones), then helper terminals.
  members(t, a, subs, kids, place, shown, listed, byPriority) {
    const last = place.lines.at(-1) !== "├";
    return [
      ...subs.map((sub, i) => this.subagentRow(t, a, sub,
        under(place, last, [i === subs.length - 1 && !kids.length ? "└" : "├"], i === 0))),
      ...kids.map(k => this.subRow(t, a.address, k,
        under(place, last, k.lines, k.first && (k.lines.length > 1 || !subs.length)), shown, listed, byPriority)),
    ];
  }

  // Agents with their pins applied, and each one's helpers (sub-agents, any depth).
  families() {
    const all = terminals();
    if (this.persist) this.restorePins(all);
    const list = agents().map(agent => {
      const request = this.pendingPins.get(agent.address);
      if (!request?.visible) return agent;
      if (request.accepted && agent.pinned === request.pinned) {
        this.pendingPins.delete(agent.address);
        return agent;
      }
      return { ...agent, pinned: request.pinned };
    });
    const listed = new Map(list.map(a => [a.address, a.status]));
    const families = new Map();
    for (const k of all) {
      if (!k.parent || k.state !== "live") continue;
      if (!families.has(k.parent)) families.set(k.parent, []);
      families.get(k.parent).push(k);
    }
    const tree = (parent, lead = []) => {
      const members = families.get(parent) ?? [];
      return members.flatMap((k, i) => {
        const last = i === members.length - 1;
        const status = listed.get(k.address) ?? (k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status);
        return [{ terminal: k, status, lines: [...lead, last ? "└" : "├"], first: i === 0 }, ...tree(k.address, [...lead, last ? "" : "│"])];
      });
    };
    const helpers = new Map(list.map(a => [a.address, tree(a.address)]));
    const nested = new Set([...helpers.values()].flatMap(ks => ks.map(k => k.terminal.address)));
    // Running Claude Code subagents count as working: a background one can outlive its agent's turn.
    const status = a => [a.status, ...helpers.get(a.address).map(k => k.status === "done" ? "idle" : k.status),
      ...(this.claude?.of(a.address) ?? []).map(() => "working")]
      .reduce((top, next) => urgency(next) > urgency(top) ? next : top, null);
    return { list, listed, helpers, nested, status };
  }

  // The agents by space, for the space tree. Each top agent keeps its place in its space
  // (pinned or not); its helpers go under it.
  forTree(t) {
    const { list, listed, helpers, nested, status } = this.families();
    const now = Date.now();
    this.track(list, now);
    const top = list.filter(a => !nested.has(a.address));
    const titles = labelsFor(top);
    const shown = focused()?.agent;
    const choices = helperChoices();
    const bySpace = new Map();
    for (const a of top) {
      if (!bySpace.has(a.space)) bySpace.set(a.space, []);
      bySpace.get(a.space).push({ agent: a, state: status(a) });
    }
    // `place`: where the agent's row sits under its space (see treeLines).
    const draw = ({ agent: a }, place) => {
      const kids = helpers.get(a.address);
      const subs = this.claude?.of(a.address) ?? [];
      const forced = kids.some(k => k.status === "blocked");
      const folded = (choices[a.address] ?? subagentsFoldedByDefault()) && !forced;
      const members = [...subs.map(() => ({ status: "working" })), ...kids];
      return [this.row(t, a, titles.get(a.address), members, now, false, folded, forced, place),
        ...(folded ? [] : this.members(t, a, subs, kids, place, shown, listed, false))];
    };
    return { bySpace, draw };
  }

  rows(t, rail) {
    const { list, listed, helpers, nested, status } = this.families();
    const now = Date.now();
    this.track(list, now);
    const top = list.filter(a => rail || a.pinned || !nested.has(a.address)).map(a => ({ agent: a, state: status(a) }));
    const byPriority = this.priority ?? !groupedBySpace();
    if (byPriority) top.sort((a, b) => urgency(b.state) - urgency(a.state)
      || this.changed[b.agent.address].at - this.changed[a.agent.address].at
      || b.agent.seq - a.agent.seq);
    const pinned = top.filter(item => item.agent.pinned);
    const rest = top.filter(item => !item.agent.pinned);

    const ordered = [...pinned, ...rest];
    setAgentOrder(ordered.map(({ agent }) => agent.address));
    // A fixed cell centered in the rail: the rail is wider where window buttons sit above it.
    if (rail) return ordered.map(({ agent: a }, i) => h_flex().flex_none().justify_center().child(h_flex().id(`agent-${a.address}`).w(36).h(26).px(1).gap(3)
      .rounded(6).flex_none().items_center().when(a.focused, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
      .tooltip(`${a.space_name} · ${a.tab_name}`).on_click(() => run("pane.focus", { pane: a.pane }))
      .on_mouse_down("right", () => this.agentMenu(a))
      .child(h_flex().flex_1().min_w(0).justify_end().child(appIcon(a.program, 15, t) ?? div().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1))))
      .child(mark(t, a.status, true))));

    const titles = labelsFor(ordered.map(({ agent }) => agent));
    const shown = focused()?.agent;
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", members: pinned }] : [];
    for (const item of rest) {
      const { agent, state } = item;
      const section = state ?? "idle";
      const id = byPriority ? `status-${section}` : `space-${agent.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(item);
      else groups.push({ id, label: byPriority ? sections[section] : agent.space_name, members: [item], state: byPriority ? section : null });
    }
    return groups.flatMap(({ id, label, members, state }) => {
      const idle = state === "idle";
      const open = idle ? this.idleOpen : !this.folded.has(id);
      const top = members.reduce((top, { agent }) => urgency(agent.status) > urgency(top) ? agent.status : top, null);
      const header = cardHeader(t, h_flex().id(`agent-section-${id}`), !open)
        .text_color(idle ? t.foreground : t[state] ?? t.foreground).child(div().font_medium().truncate().child(label))
        .when(byPriority || !open, el => el.child(div().text_color(t.dim).child(String(members.length))))
        .on_click((_e, cx) => {
          if (idle) {
            this.idleOpen = !open;
            if (this.persist) localStorage.setItem("idle.open", String(this.idleOpen));
          } else if (open) this.folded.add(id);
          else this.folded.delete(id);
          cx.notify();
        })
        .child(div().flex_1())
        .when(!open && !byPriority && top && top !== "idle", el => el.child(mark(t, top, true)))
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).text_color(t.dim));
      const choices = helperChoices();
      const card = [header, ...(open ? members.flatMap(({ agent: a }) => {
        const kids = helpers.get(a.address);
        const subs = this.claude?.of(a.address) ?? [];
        const forced = kids.some(k => k.status === "blocked");
        // Until the person chooses, the default decides; a helper that needs you always shows.
        const folded = (choices[a.address] ?? subagentsFoldedByDefault()) && !forced;
        const members = [...subs.map(() => ({ status: "working" })), ...kids];
        return [this.row(t, a, titles.get(a.address), members, now, byPriority, folded, forced),
          ...(folded ? [] : this.members(t, a, subs, kids, { c0: 15.5, lines: [], below: byPriority || a.pinned ? 20 : 4 }, shown, listed, byPriority))];
      }) : [])];
      return card.map((el, i) => cardSlice(t, el, i === 0, i === card.length - 1));
    });
  }
}
