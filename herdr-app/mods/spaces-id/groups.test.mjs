// Run: node ~/.config/herdr-app/mods/spaces-id/groups.test.mjs
import assert from "node:assert/strict";
import { folderGroups, orderOf, moveGroup, movesTo, urgent, rowTitle } from "./groups.js";

const HOME = "/Users/me";
const repo = (path, linked = false, machine = null) => ({ name: path.split("/").pop(), repo: JSON.stringify([machine, `${path}/.git`]), linked });
const row = (id, cwd, g = null, machine = null) => ({ w: { id }, g, machine, cwd });
const shape = (groups) => groups.map((g) => [g.name, ...g.rows.map((r) => r.w.id)]);

const app = `${HOME}/code/app`;
const rows = [
  row("tree", `${HOME}/code/app-ns-1`, repo(app, true)),
  row("other", `${HOME}/code/other`, repo(`${HOME}/code/other`)),
  row("main", app, repo(app)),
  row("sub", `${app}/src`, repo(app)),
  row("plain", `${HOME}/Downloads/notes`),
  row("home", HOME),
];
const groups = folderGroups(rows, HOME);
assert.deepEqual(shape(groups), [["app", "main", "sub", "tree"], ["other", "other"], ["notes", "plain"], ["~", "home"]]);
assert.equal(groups[0].path, app, "a folder shows its main checkout, also when a worktree comes first");
assert.equal(folderGroups([row("a", app, repo(app)), row("b", app, repo(app, false, "vps"), "vps")], HOME).length, 2, "the same path on two machines is two folders");
assert.equal(folderGroups([row("a", "/x/api"), row("b", "/y/api")], HOME).length, 2, "the same name in two places is two folders");
assert.deepEqual(folderGroups([], HOME), []);
assert.equal(folderGroups([row("a", "")], HOME)[0].name, "~", "a space with no folder yet");
console.log("ok  folders");

const apply = (order, moves) => {
  const now = [...order];
  for (const m of moves) now.splice(m.index - 1, 0, now.splice(now.indexOf(m.id), 1)[0]);
  return now;
};
const order = rows.map((r) => r.w.id);
assert.deepEqual(apply(order, movesTo(order, orderOf(groups))), orderOf(groups));
assert.deepEqual(movesTo(orderOf(groups), orderOf(groups)), [], "a sorted window gets no moves");
const sorted = orderOf(groups).map((id) => rows.find((r) => r.w.id === id));
assert.deepEqual(orderOf(folderGroups(sorted, HOME)), orderOf(groups), "a second pass changes nothing");
console.log("ok  order");

assert.deepEqual(shape(moveGroup(groups, groups[0].key, groups[2].key)).map(([name]) => name), ["other", "notes", "app", "~"]);
assert.deepEqual(shape(moveGroup(groups, groups[3].key, groups[0].key)).map(([name]) => name), ["~", "app", "other", "notes"]);
assert.equal(moveGroup(groups, "gone", groups[0].key), groups);
console.log("ok  move a folder");

assert.equal(urgent(["idle", "working", "done"]), "done");
assert.equal(urgent(["idle", "blocked", null]), "blocked");
assert.equal(urgent([null]), null);
assert.equal(rowTitle({ name: "app", named: false }, "Fix the login", false), "Fix the login");
assert.equal(rowTitle({ name: "release", named: true }, "Fix the login", false), "release");
assert.equal(rowTitle({ name: "release", named: true }, "Fix the login", true), "release · Fix the login");
console.log("ok  status and title");
