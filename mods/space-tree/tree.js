// The space tree: each space's agents under it, worktree spaces (and their agents) under
// their repo's space. A space folds; folded, it says how many agents it hides and the
// most urgent state among them.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { setAgentOrder } from "herdr";
import { mark, urgency } from "./agents.js";

// Left indent (px) of an agent row under a space row, and under a worktree row.
const UNDER_SPACE = 16;
const UNDER_WORKTREE = 38;

export class SpaceTree {
  constructor(spaceList, agentList, persist) {
    this.spaces = spaceList;
    this.agents = agentList;
    this.persist = persist;
    this.foldable = new Set();
    try { this.folded = new Set(JSON.parse(localStorage.getItem("tree.folded") ?? "[]")); }
    catch { this.folded = new Set(); }
  }

  save() {
    if (this.persist) localStorage.setItem("tree.folded", JSON.stringify([...this.folded]));
  }

  toggle(id, cx) {
    this.folded.has(id) ? this.folded.delete(id) : this.folded.add(id);
    this.save();
    cx.notify();
  }

  // True when every space that can fold (it has agents or worktrees) is folded.
  allFolded() {
    return this.foldable.size > 0 && [...this.foldable].every(id => this.folded.has(id));
  }

  // Folds every space that can fold, or unfolds them all. Each space's chevron still works.
  foldAll(fold) {
    if (fold) for (const id of this.foldable) this.folded.add(id);
    else this.folded.clear();
    this.save();
  }

  // The rows, and agent.next / agent.prev in the order they show (folded ones too).
  rows(t, collapsed, sp) {
    const { bySpace, draw } = this.agents.forTree(t);
    const order = [];
    const foldable = new Set();
    const of = id => bySpace.get(id) ?? [];
    const rows = this.spaces.rows(t, collapsed, sp, {
      folded: id => this.folded.has(id),
      tail: (r, worktrees) => {
        const own = of(r.w.id);
        // A repo's row lists its worktrees' agents too: they may be folded out of sight.
        if (!r.tree) for (const s of [r, ...worktrees]) order.push(...of(s.w.id).map(item => item.agent.address));
        const hidden = [...own, ...worktrees.flatMap(k => of(k.w.id))];
        if (!hidden.length && !worktrees.length) return null;
        foldable.add(r.w.id);
        return this.fold(t, r.w.id, hidden);
      },
      below: r => of(r.w.id).flatMap(item => draw(item, r.tree ? UNDER_WORKTREE : UNDER_SPACE)),
    });
    // Agents whose space has no row yet (a space still loading) keep their place in the cycle.
    const placed = new Set(order);
    for (const items of bySpace.values()) for (const { agent } of items) if (!placed.has(agent.address)) order.push(agent.address);
    setAgentOrder(order);
    // Spaces under a folded repo space aren't drawn: they keep their last state.
    if (!collapsed) this.foldable = new Set([...foldable, ...[...(this.foldable ?? [])].filter(id => this.folded.has(id) && !foldable.has(id) && sp.some(s => s.id === id))]);
    return rows;
  }

  // The fold button at a space row's end. Folded: "3" and the most urgent state it hides.
  fold(t, id, hidden) {
    const open = !this.folded.has(id);
    const top = hidden.reduce((top, item) => urgency(item.state) > urgency(top) ? item.state : top, null);
    return h_flex().id(`tree-fold-${id}`).h(18).px(3).gap(3).flex_none().items_center().rounded(4)
      .text_size(11.5).text_color(t.dim).cursor_pointer()
      .hover(s => s.bg(t.hover).text_color(t.foreground))
      .tooltip(open ? "Fold" : "Unfold")
      // The row selects its space on mouse up after a press on it: this button keeps the press.
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.toggle(id, cx); })
      .when(!open && hidden.length > 0, el => el.child(div().child(String(hidden.length))))
      .when(!open && Boolean(top) && top !== "idle", el => el.child(mark(t, top, true)))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11));
  }
}
