# Space Tree for Herdr

One sidebar list for the [Herdr](https://herdr.dev) desktop app's spaces and
agents, like the T3 Code and Orca sidebars: each space with its agents under it,
so you always see which space runs which agent.

```
● my-app                                  ⌄
    Fix the login bug                 3m  ◌
      └ Research the auth flow  Explore   ◌
    ⎇ feature-x                           ⌄
        Claude Code                  <1m  ○
● docs                         ↓3    1 ● ›
```

- Each space shows its agents under it. A worktree space sits under its repo's
  space, and its agents sit under the worktree.
- An agent's subagents sit under the agent:
  - helper terminals it started with `hc run`, and
  - Claude Code's own subagents (its Agent tool), while they run, with their
    description and type. Click one to read its thread over the tab: the
    prompt, the replies and each tool call (click a call for its result). It
    updates while the subagent works. **Keep as tab** opens it in a tab.
- A Claude Code agent that has `cd`'d into another git checkout than the one it
  started in shows where on its row: the branch of another worktree of the same
  repo (`⎇ fix-login`), or another repo and its branch (`⎇ docs · spike`; main and
  master go without saying). The agent stays under its own space. Only a `cd`
  counts: an agent that works through `git -C` or absolute paths shows nothing.
- Click a space to switch to it, and an agent to focus it. Drag a space to move it.
  Right-click a space for its menu (rename, color, worktrees, close).
  Right-click an agent, in the tree or the flat list, to close it.
- Spaces can sit in groups: a card with a header that folds it, and its spaces
  under the header.
  Right-click a space and pick **Group** to put it in a group, a new one or
  none. Drop a space on a space in a group to add it there. Right-click a
  group's header to rename it, remove it (its spaces stay), or fold or unfold
  all groups. Spaces in no group come first. A group holds the spaces of one
  machine. Groups are kept on this computer (Herdr's shared state) by space id,
  so they outlast a restart.
- The chevron at the end of a space folds it. A folded repo space hides its
  worktrees too. Folded, it shows how many agents it hides and the most urgent
  state among them (needs you, done, working).
- Right-click a Claude Code subagent and pick **Stop subagent**. Its thread has
  a **Stop** button too, which asks before it does. Claude Code has no API for this, so the
  mod types `/tasks` into the agent's terminal and picks the subagent by name.
  It needs an empty prompt, and says why when it can't.
- The header counts the agents and the ones that need you. Its buttons:
  - **Chevrons**: fold every group and space at once, or unfold them all.
  - **Bot**: fold or unfold the subagents of every agent at once. New agents
    start that way. Each agent's own chevron still works, and a subagent that
    needs you always shows.
  - **Clock**: a flat list of agents, most urgent first. **Layers** brings the
    tree back. Each agent in the list has two lines: what it's about, then its
    space, with the repo and branch where the space's name doesn't say them.
  - **+**: a new space.
- `agent.next` and `agent.prev` go through the agents in the tree's order.

## Install

For Linux and macOS. It is tested on Linux only, with Herdr 0.1.21.

Installing is two steps: copy the mod, then put it in a layout of your own.
Herdr's shipped `main` layout can't change its structure, so the mod needs a
cloned layout. Do both steps on each computer where you run the Herdr window.

### The easy way

Give your agent in Herdr this link and ask it to add the mod and use it in
place of the sidebar's Spaces and Agents lists:

```
https://github.com/iraklisg/herdr-space-tree
```

### By hand

1. Copy the mod and check it:

   ```sh
   git clone https://github.com/iraklisg/herdr-space-tree
   cp -r herdr-space-tree/mods/space-tree ~/.config/herdr-app/mods/
   herdr-app check ~/.config/herdr-app/mods/space-tree
   ```

   The mod has `"place": "none"`, so nothing changes in the window yet.

2. If you don't have your own layout yet, clone the one you use:

   ```sh
   herdr-app do layout.clone '{"name":"main","as":"my-main"}'
   ```

   This makes `~/.config/herdr-app/layouts/my-main.json` and shows it.

3. In `layouts/my-main.json`, find the `sidebar-lists` column. It holds two
   blocks, `spaces` and `agents`, both with the `sheet-side` mod. Replace the
   whole column with this one block:

   ```json
   {
     "id": "sidebar-tree",
     "type": "block",
     "size": { "weight": 1 },
     "min": 90,
     "content": { "mod": "space-tree", "props": { "part": "tree" } }
   }
   ```

   Herdr reloads the layout when you save. If it can't read the file, it keeps
   the last good layout and writes why to `~/.config/herdr-app/layout.error`.

4. Run `herdr-app status` and look for errors.

The sidebar's top (search) and footer (machines, settings) stay Herdr's
`sheet-side`. If something goes wrong, `ctrl-alt-shift-escape` always brings
back Herdr's default layout.

### Notes

- A cloned layout does not get Herdr's later changes to the original layout,
  and this mod does not get Herdr's later changes to `sheet-side`.
- If `my-main.json` is a symlink (from a dotfiles repo, for example), Herdr
  may not see your edit. Run `touch -h ~/.config/herdr-app/layouts/my-main.json`
  after you save.
- The mod uses the icons of Herdr's shipped `workspace-chrome` mod.
- To update, pull the repo and copy `mods/space-tree` again.

## Claude Code's subagents

Claude Code's subagents run inside its process, not in terminals, so Herdr does
not see them. The mod reads Claude Code's own files instead:
`~/.claude/sessions/<pid>.json` (which session a process runs) and
`~/.claude/projects/<folder>/<session>/subagents/` (each subagent's meta file and
thread). It runs `hc get` and `pgrep` to find a terminal's Claude Code process.

- These files are not a documented format. A Claude Code update can break the
  subagent rows and threads. The rest of the tree keeps working.
- It works for agents on this computer only, not on machines added with
  `hc machine add`.
- It looks every 2 seconds, and only while a Claude Code agent works or has
  subagents running.
- Other agents (Codex, pi) keep their threads in other places, so their own
  subagents don't show.

## License

Apache-2.0. The code comes from the `sheet-side` mod shipped with Herdr
(Apache-2.0). The icons are from [Lucide](https://lucide.dev) (ISC): see
[mods/space-tree/icons/LICENSE-Lucide.txt](mods/space-tree/icons/LICENSE-Lucide.txt).
