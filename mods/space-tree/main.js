// One sidebar list for spaces and agents: each space with its agents under it, worktree
// spaces under their repo's, helpers under their agent. A header button switches to a
// flat list, most urgent first. Adapted from Herdr's sheet-side (spaces and agents parts).

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, checking, layout, props, run, spaces, theme } from "herdr";
import { AgentList, subagentsFoldedByDefault } from "./agents.js";
import { SidebarMenu, icon } from "./menus.js";
import { SpaceList } from "./spaces.js";
import { SpaceTree } from "./tree.js";
import { foldAllGroups, readGroups } from "./groups.js";
import { ClaudeSubagents } from "./claude.js";
import { ThreadView } from "./thread.js";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, toggleSidebar } from "./sidebar.js";

const VIEWS = {
  tree: { icon: "layers", label: "Spaces and their agents" },
  priority: { icon: "clock", label: "Agents, most urgent first" },
};

export default class SpaceTreeView extends View {
  init(_props, cx) {
    const options = props();
    if (options?.menu) { this.menu = new SidebarMenu(options, cx); return; }
    // A Claude Code subagent's thread: over the tab (an overlay) or as a tab's pane.
    if (options?.thread) { this.thread = new ThreadView(options.thread, options.overlay ?? null, cx); return; }
    this.persist = !checking();
    this.spaces = new SpaceList(cx, this.persist);
    this.agents = new AgentList(cx, this.persist);
    this.agents.priority = true; // the flat view; the tree draws its own groups
    this.agents.spaceList = this.spaces; // for each agent's repo and branch
    if (this.persist) {
      this.agents.claude = new ClaudeSubagents(cx);
      cx.timer.every(300, cx => this.agents.takeStopRequest(cx));
    }
    this.tree = new SpaceTree(this.spaces, this.agents, this.persist);
    this.scroll = ScrollHandle.new();
    this.view = localStorage.getItem("tree.view") === "priority" ? "priority" : "tree";
  }

  button(t, id, glyph, label, action) {
    return h_flex().id(id).size(26).flex_none().items_center().justify_center().rounded(7)
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(icon(glyph, 15));
  }

  // "Spaces 12 · 2 need you" (or "Agents 3 · …"): the window has no status row to count agents.
  title(t) {
    const list = agents();
    const needs = list.filter(a => a.status === "blocked").length;
    const [count, noun] = this.view === "tree" ? [spaces().length, "space"] : [list.length, "agent"];
    return h_flex().gap(6).items_center().min_w(0)
      .child(this.view === "tree" ? "Spaces" : "Agents")
      .when(count > 0, el => el.child(div().text_color(t.dim).opacity(0.8)
        .tooltip(`${count} ${noun}${count === 1 ? "" : "s"}`).child(String(count))))
      .when(needs > 0, el => el.child(div().truncate().text_color(t.blocked).child(`${needs} ${needs === 1 ? "needs" : "need"} you`)));
  }

  header(t) {
    const other = this.view === "tree" ? "priority" : "tree";
    const switchView = (_e, cx) => {
      this.view = other;
      if (this.persist) localStorage.setItem("tree.view", other);
      cx.notify();
    };
    return h_flex().h(30).flex_none().mt(1).mx(8).px(8).gap(2).items_center()
      .text_size(11.5).font_medium().text_color(t.dim)
      .child(div().flex_1().min_w(0).child(this.title(t)))
      .when(this.view === "tree", el => el.child(this.spacesButton(t)))
      .child(this.subagentsButton(t))
      .child(this.button(t, "tree-view", VIEWS[other].icon, `Show ${VIEWS[other].label.toLowerCase()}`, switchView))
      .child(this.button(t, "tree-new-space", "plus", "New space", () => run("space.new")));
  }

  // Folds or unfolds every group and space at once; the icon says what a click does.
  spacesButton(t) {
    const groups = readGroups().list;
    // Folded once nothing is left to fold, and something can unfold.
    const spaces = this.tree.foldable.size > 0;
    const folded = (spaces || groups.length > 0) && (!spaces || this.tree.allFolded()) && groups.every(g => g.folded);
    return h_flex().id("tree-fold-spaces").size(26).flex_none().items_center().justify_center().rounded(7)
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .tooltip(folded ? "Unfold all spaces" : "Fold all spaces")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        this.tree.foldAll(!folded);
        foldAllGroups(!folded);
        cx.notify();
      })
      .child(svg(`mods/space-tree/icons/chevrons-${folded ? "up-down" : "down-up"}.svg`).size(15).flex_none());
  }

  // Folds or unfolds every agent's subagents (Claude Code's and helper terminals) at once.
  // Lit while they show.
  subagentsButton(t) {
    const folded = subagentsFoldedByDefault();
    return h_flex().id("tree-subagents").size(26).flex_none().items_center().justify_center().rounded(7)
      .when(!folded, el => el.bg(t.selected).text_color(t.foreground))
      .when(folded, el => el.text_color(t.dim))
      .hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .tooltip(folded ? "Show subagents" : "Hide subagents")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { this.agents.foldAll(!folded); cx.notify(); })
      .child(svg("mods/space-tree/icons/bot.svg").size(15).flex_none());
  }

  revealSpace() {
    if (this.view === "tree" && this.spaces.activeAt >= 0) this.scroll.scroll_to_item(this.spaces.activeAt);
  }

  cancelSpaceDrag(cx) {
    if (this.spaces.pressed === null) return;
    this.spaces.pressed = this.spaces.over = null;
    cx.notify();
  }

  render() {
    const t = theme();
    if (this.menu) return this.menu.render(t);
    if (this.thread) return this.thread.render(t);
    const node = findNode(layout(), SIDEBAR.id);
    const narrow = !expanded(node?.size?.px ?? DEFAULT_SIDEBAR_WIDTH);
    const allSpaces = spaces();
    const tree = this.view === "tree";
    const rows = tree ? this.tree.rows(t, narrow, allSpaces) : this.agents.rows(t, narrow);
    const active = allSpaces.find(s => s.active)?.id;
    if (tree && (active !== this.revealed || this.spaces.activeAt !== this.revealedAt || this.narrow !== narrow)) {
      this.revealed = active;
      this.revealedAt = this.spaces.activeAt;
      this.narrow = narrow;
      this.revealSpace();
    }
    return v_flex().size_full().min_h(0).text_size(13)
      .on_window_mouse_move((e, cx) => {
        if (e.pressed_button !== "left") this.cancelSpaceDrag(cx);
      })
      .when(!narrow, el => el.child(this.header(t)))
      .child(v_flex().id("space-tree").flex_1().min_h(0).px(narrow ? 0 : 8)
        .overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .on_size_change((_size, cx) => {
          if (this.spaces.activeAt < 0) return;
          this.revealSpace();
          cx.notify();
        })
        .on_mouse_up("left", (_e, cx) => this.cancelSpaceDrag(cx))
        .children(rows))
      .when(narrow, el => el.child(h_flex().h(28).flex_none().items_center().justify_center()
        .child(div().id("space-tree-expand").text_color(t.dim).hover(s => s.text_color(t.foreground)).tooltip("Expand sidebar")
          .on_click(toggleSidebar).child("»"))));
  }
}
