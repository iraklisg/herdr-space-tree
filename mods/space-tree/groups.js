// Space groups: foldable parts of the space list, after the spaces in no group. Herdr has no groups, so the
// mod keeps them in shared state (this computer's ~/.config/herdr-app/shared.json, read by
// every copy of the mod and kept across restarts), by space id: Herdr keeps a space's id
// for as long as the space lives. A group holds spaces of one machine only, because
// space.move keeps each machine's spaces together. A worktree space follows its repo's
// space, not its own group. A group with no spaces left goes away.

import { setShared, shared } from "herdr";

const KEY = "space-tree.groups";

// { list: [{ id, name, machine, folded }], of: { spaceId: groupId } }, a copy to change.
export function readGroups() {
  const value = shared(KEY);
  const list = Array.isArray(value?.list) ? value.list.filter(g => g && typeof g.id === "string") : [];
  const of = value?.of && typeof value.of === "object" && !Array.isArray(value.of) ? value.of : {};
  return JSON.parse(JSON.stringify({ list, of }));
}

function save(groups) {
  const used = new Set(Object.values(groups.of));
  groups.list = groups.list.filter(g => used.has(g.id));
  const known = new Set(groups.list.map(g => g.id));
  for (const [space, id] of Object.entries(groups.of)) if (!known.has(id)) delete groups.of[space];
  setShared(KEY, groups);
}

// The groups a space on `machine` can join.
export const groupsOn = machine => readGroups().list.filter(g => (g.machine ?? null) === (machine ?? null));

export function groupOf(space) {
  const groups = readGroups();
  return groups.list.find(g => g.id === groups.of[space]) ?? null;
}

export function newGroup(name, machine, space) {
  const groups = readGroups();
  let n = groups.list.length + 1;
  while (groups.list.some(g => g.id === `g${n}`)) n++;
  groups.list.push({ id: `g${n}`, name, machine: machine ?? null, folded: false });
  groups.of[space] = `g${n}`;
  save(groups);
}

// Puts a space in a group, or out of its group (null).
export function joinGroup(space, id) {
  const groups = readGroups();
  if ((groups.of[space] ?? null) === id) return;
  if (id === null) delete groups.of[space];
  else groups.of[space] = id;
  save(groups);
}

export function renameGroup(id, name) {
  const groups = readGroups();
  const group = groups.list.find(g => g.id === id);
  if (!group || group.name === name) return;
  group.name = name;
  save(groups);
}

// The group goes, its spaces stay (out of any group).
export function ungroup(id) {
  const groups = readGroups();
  for (const [space, of] of Object.entries(groups.of)) if (of === id) delete groups.of[space];
  save(groups);
}

export function toggleGroup(id) {
  const groups = readGroups();
  const group = groups.list.find(g => g.id === id);
  if (!group) return;
  group.folded = !group.folded;
  save(groups);
}

// Folds (or unfolds) every group at once. The spaces in them keep their own folds.
export function foldAllGroups(fold) {
  const groups = readGroups();
  if (groups.list.every(g => Boolean(g.folded) === fold)) return;
  for (const g of groups.list) g.folded = fold;
  save(groups);
}

// Forgets the spaces that are gone. `ids`: every space's id, once all machines have answered.
export function pruneGroups(ids) {
  const groups = readGroups();
  const gone = Object.keys(groups.of).filter(space => !ids.has(space));
  if (!gone.length) return;
  for (const space of gone) delete groups.of[space];
  save(groups);
}
