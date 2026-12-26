// Run: node ~/.config/herdr-app/mods/pane-id/main.test.mjs
// Counts what the header reads and redraws when briefs change.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const harness = new URL("../pr/harness.mjs", import.meta.url).href;
registerHooks({ resolve: (specifier, context, next) => (["gpui-kit", "gpui-base", "herdr"].includes(specifier) ? { url: harness, shortCircuit: true } : next(specifier, context)) });
const { world, reset, cx, collect } = await import("../pr/harness.mjs");
const { default: Pane } = await import("./main.js");

const idle = () => new Promise((resolve) => setTimeout(resolve, 5));
const brief = (next, at = 1) => JSON.stringify({ terminal: "t1", goal: "Goal", next, owner: "you", at });

async function open() {
  world.storage = new Map();
  let reads = 0;
  reset({
    props: { pane: "p1" }, watches: [],
    panes: [{ pane: "p1", terminal: "t1", tab: "a", cwd: "/repo", status: "idle", program: { name: "Claude Code", agent: true } }],
    focused: { tab: "a", pane: "p1", terminal: "t1" },
    files: { "/app/briefs/t1.json": brief("First step") },
    read: async (path) => { reads++; return world.files[path] ?? null; },
  });
  const view = new Pane();
  view.init(null, cx);
  await idle();
  const text = () => { collect(view.render(cx)); return world.texts.join("\n"); };
  const report = async (...paths) => { const before = [reads, world.notified]; world.watches.shift().resolve(paths); await idle(); return [reads - before[0], world.notified - before[1]]; };
  return { text, report };
}

{ // Only news about the terminal of this header costs a read, and only new text costs a redraw.
  const { text, report } = await open();
  assert.ok(text().includes("First step"));
  assert.deepEqual(await report("/app/briefs/t2.json", "/app/briefs/t11.json", "/app/briefs/tmpab.tmp"), [0, 0], "the briefs of others");
  assert.deepEqual(await report("/app/briefs/t1.json"), [1, 0], "the same brief again");
  world.files["/app/briefs/t1.json"] = brief("Second step", 2);
  assert.deepEqual(await report("/app/briefs/t1.json"), [1, 1], "a new brief");
  assert.ok(text().includes("Second step"));
  world.files["/app/briefs/t1.json"] = brief("Third step", 3);
  assert.deepEqual(await report("/app/briefs"), [1, 1], "the folder itself stands for every file");
  delete world.files["/app/briefs/t1.json"];
  assert.deepEqual(await report(), [1, 1], "no path: anything can be new");
  assert.ok(!text().includes("Third step"));
  assert.equal(world.watches.length, 1, "one watch waits");
}
{ // A brief that is written while the header reads the last one is not missed.
  const { text, report } = await open();
  let release;
  const read = world.read;
  world.read = async (path) => { const old = world.files[path]; await new Promise((resolve) => { release = resolve; }); return old; };
  await report("/app/briefs/t1.json");
  world.files["/app/briefs/t1.json"] = brief("Written late", 9);
  assert.equal(world.watches.length, 1, "the next watch waits during the read");
  world.watches.shift().resolve(["/app/briefs/t1.json"]);
  world.read = read;
  release();
  await idle();
  assert.ok(text().includes("Written late"));
}
console.log("pane-id: ok");
