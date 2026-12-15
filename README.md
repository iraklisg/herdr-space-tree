# Space Tree for Herdr

One sidebar list for the [Herdr](https://herdr.dev) desktop app's spaces and
agents, like the T3 Code and Orca sidebars: each space with its agents under it.

- Each space shows its agents under it. A worktree space sits under its repo's
  space, and its agents sit under the worktree.
- An agent's helpers (terminals started from it with `hc run`) sit under the agent.
- Click a space to switch to it, and an agent to focus it. Drag a space to move it.
- The chevron at the end of a space folds it. A folded repo space hides its
  worktrees too. Folded, it shows how many agents it hides and the most
  urgent state among them ("Needs you", working, done).
- The header counts the agents and the ones that need you. Its clock button
  shows a flat list, most urgent first; the layers button brings the tree back.
- The chevrons button in the header folds every space at once, or unfolds them
  all. Each space's chevron still works after it.
- The bot button in the header folds or unfolds the subagents of every agent at
  once (Claude Code's own and helper terminals), and new agents start that way.
  Each agent's chevron still folds its own. A subagent that needs you always shows.
- `agent.next` and `agent.prev` go through the agents in the tree's order.

- Claude Code's own subagents (its Agent tool) sit under their agent while they
  run, with their description and type. Click one to read its thread over the
  tab: the prompt, the replies and each tool call (click a call for its result).
  It updates while the subagent works. "Keep as tab" opens it in a tab.

Claude Code's subagents run inside its process, not in terminals, so Herdr does
not see them. The mod reads Claude Code's own files: `~/.claude/sessions/<pid>.json`
and `~/.claude/projects/<folder>/<session>/subagents/`. These are not a documented
format, so a Claude Code update can break the subagent rows and threads (the rest
of the tree keeps working). It works for agents on this computer only. It polls
every 2 seconds, and only while a Claude Code agent works or has subagents running.

## Install

For Linux and macOS. It is not tested on Windows.

Copy `mods/space-tree/` into `~/.config/herdr-app/mods/` and run
`herdr-app check ~/.config/herdr-app/mods/space-tree`.

Then use it in place of the sidebar's Spaces and Agents lists. Clone the layout
you use (`herdr-app do layout.clone '{"name":"main","as":"my-main"}'`), and in
`layouts/my-main.json` replace the `sidebar-lists` column (the `spaces` and
`agents` blocks) with:

```json
{ "id": "sidebar-tree", "type": "block", "size": { "weight": 1 }, "min": 90,
  "content": { "mod": "space-tree", "props": { "part": "tree" } } }
```

The sidebar's top and footer stay Herdr's `sheet-side`. The mod uses the icons
of Herdr's `workspace-chrome` mod.

A cloned layout does not get Herdr's later changes to the original layout, and
this mod does not get Herdr's later changes to `sheet-side`.
