// Run: node ~/.config/herdr-app/mods/spaces-id/main.test.mjs
// Presses the folders and sessions of the list in a stand-in for the Herdr window.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const world = { spaces: [], panes: [], runs: [], storage: new Map() };
globalThis.world = world;
globalThis.localStorage = {
  getItem: (key) => world.storage.get(key) ?? null,
  setItem: (key, value) => world.storage.set(key, value),
};

const states = new WeakMap();
const element = () => {
  const state = { id: null, on: {}, texts: [], kids: [], icons: [], calls: {} };
  const attach = (kid) => (typeof kid === "string" ? state.texts.push(kid) : state.kids.push(states.get(kid)));
  const proxy = new Proxy({}, {
    get: (_target, name) => (...args) => {
      state.calls[name] = args;
      if (name === "id") state.id = args[0];
      else if (name === "when") { if (args[0]) args[1](proxy); }
      else if (name === "child" || name === "content") attach(args[0]);
      else if (name === "children") args[0].forEach(attach);
      else if (["on_click", "on_mouse_move", "on_hover", "on_size_change"].includes(name)) state.on[name] = args[0];
      else if (name === "on_mouse_down" || name === "on_mouse_up") { if (args[0] === "left") state.on[name] = args[1]; }
      return proxy;
    },
  });
  states.set(proxy, state);
  return proxy;
};
world.api = {
  "gpui-kit": { View: class {}, div: element, image: element, svg: (path) => { const el = element(); states.get(el).icons.push(path); return el; } },
  "gpui-base": {
    v_flex: element, h_flex: element,
    ScrollHandle: { new: () => ({ scroll_to_item: (index) => { world.scrolledTo = index; } }) },
    Popup: { new: (_id, child) => child },
  },
  herdr: {
    spaces: () => world.spaces.map((s, i) => ({ index: i + 1, machine: null, named: false, active: false, ...s })),
    panes: () => world.panes, terminals: () => [], machines: () => [{ name: null, layout: "ready" }],
    run: (name, args) => {
      world.runs.push([name, args]);
      if (name !== "space.move") return;
      const from = world.spaces.findIndex((s) => s.id === args.id);
      world.spaces.splice(args.index - 1, 0, world.spaces.splice(from, 1)[0]);
    },
    openOverlay() {}, hc: async (args) => world.hc?.(args) ?? { code: 1 }, exec: async (command, args) => world.exec?.(command, args) ?? { code: 1 }, watchFolder: () => new Promise(() => {}),
    theme: () => new Proxy({}, { get: () => "#112233" }), shared: () => ({}), setShared() {}, window: () => world.window ?? { active: true },
    layout: () => ({ id: "sidebar", size: { px: 268 } }), settings: () => ({ font_family: "Mono" }), home: () => "/Users/me",
  },
};
registerHooks({
  resolve: (name, context, next) => (world.api[name] ? { url: `stand-in:${name}`, shortCircuit: true } : next(name, context)),
  load(url, context, next) {
    if (!url.startsWith("stand-in:")) return next(url, context);
    const name = url.slice("stand-in:".length);
    const source = Object.keys(world.api[name]).map((key) => `export const ${key} = globalThis.world.api[${JSON.stringify(name)}].${key};`).join("\n");
    return { format: "module", source, shortCircuit: true };
  },
});
const { default: Spaces } = await import("./main.js");

const cx = { notify() { cx.redraws++; }, redraws: 0, spawn: (task) => task(cx), timer: { every: (ms, tick) => { cx.timers[ms] = tick; }, after() {} }, timers: {}, stop_propagation() { cx.stopped = true; }, write_to_clipboard(text) { world.clipboard = text; } };
const git = (path, linked = false) => ({ name: path.split("/").pop(), branch: "main", repo: JSON.stringify([null, `${path}/.git`]), linked });
const key = (path) => JSON.stringify([null, path]);

const APP = "/Users/me/code/app", TREE = "/Users/me/code/app-ns-1", DOCS = "/Users/me/docs";
const claude = { name: "Claude Code", key: "claude", agent: true, icon: "icons/claude.svg" };
const pane = (n, tab, cwd, title, status) => ({ pane: `p${n}`, terminal: `t${n}`, tab, cwd, title, status, program: claude });

function open() {
  world.spaces = [
    { id: "tree", name: "app", tabs: [{ id: "a", name: "1" }], folder: TREE },
    { id: "docs", name: "docs", tabs: [{ id: "b", name: "1" }], folder: DOCS },
    { id: "app", name: "app", tabs: [{ id: "c", name: "1" }], folder: APP, active: true },
  ];
  world.panes = [
    pane(1, "a", TREE, "✳ Add a timer", "idle"),
    pane(2, "b", DOCS, "✳ Write the guide", "done"),
    pane(3, "c", APP, "✳ Fix the login", "working"),
    pane(4, "c", APP, "✳ Claude Code", "blocked"),
  ];
  world.runs = [];
  const view = new Spaces();
  view.init({}, cx);
  view.git = { [key(APP)]: git(APP), [key(TREE)]: git(APP, true), [key(DOCS)]: null };
  return view;
}

function drawn(view) {
  const found = new Map(), texts = [];
  const walk = (state) => {
    if (state.id) { assert.ok(!found.has(state.id), `two elements have the id ${state.id}`); found.set(state.id, state); }
    texts.push(...state.texts);
    state.kids.forEach(walk);
  };
  walk(states.get(view.render()));
  return { found, texts };
}
const at = (view, id) => drawn(view).found.get(id) ?? assert.fail(`${id} is not on screen`);
const chain = (view, id) => {
  const path = [];
  const walk = (state) => { if (state.id === id) { path.push(state); return true; } if (!state.kids.some(walk)) return false; path.push(state); return true; };
  walk(states.get(view.render()));
  return path;
};
function send(view, id, event) {
  cx.stopped = false;
  for (const state of chain(view, id)) { state.on[event]?.({}, cx); if (cx.stopped) break; }
}
const press = (view, id) => { send(view, id, "on_mouse_down"); send(view, id, "on_mouse_up"); send(view, id, "on_click"); };
const drag = (view, from, to) => { send(view, from, "on_mouse_down"); send(view, to, "on_mouse_move"); send(view, to, "on_mouse_up"); };
const label = (path) => `folder-${path === APP ? git(APP).repo : key(path)}`;
const order = () => world.spaces.map((s) => s.id);

{
  const view = open();
  const { found, texts } = drawn(view);
  assert.ok(found.has(label(APP)) && found.has(label(DOCS)));
  assert.equal([...found.keys()].filter((id) => id.startsWith("folder-[")).length, 2, "the worktree has no label of its own");
  for (const text of ["Fix the login", "Add a timer", "Write the guide", "~/code/app", "~/docs"]) assert.ok(texts.includes(text), text);
  assert.ok(texts.includes("Claude Code"), "a session with no title yet shows its program");
  assert.deepEqual(order(), ["app", "tree", "docs"], "the window follows the list");
  world.runs = [];
  drawn(view);
  assert.deepEqual(world.runs, [], "a sorted window gets no more moves");
  console.log("ok  folders and titles");
}

{
  const view = open();
  drawn(view);
  world.runs = [];
  press(view, label(APP));
  const { found } = drawn(view);
  assert.ok(!found.has("space-app") && !found.has("space-tree") && found.has("space-docs"));
  assert.equal(world.scrolledTo, 0, "the list keeps the label of the shown space in view");
  const restarted = new Spaces();
  restarted.init({}, cx);
  restarted.git = view.git;
  assert.ok(!drawn(restarted).found.has("space-app"), "a folded folder stays folded after a restart");
  press(view, label(APP));
  assert.ok(drawn(view).found.has("space-app"));
  assert.deepEqual(world.runs, [], "a fold does not change the shown space");
  console.log("ok  fold and open");
}

{
  const view = open();
  drawn(view);
  world.runs = [];
  press(view, "space-session-t2");
  press(view, "space-session-t4");
  press(view, "space-session-t1");
  assert.deepEqual(world.runs, [["space.select", { id: "docs" }], ["pane.focus", { pane: "p4" }], ["space.select", { id: "tree" }]]);
  world.runs = [];
  press(view, "space-term-t2");
  assert.equal(world.clipboard, "hc-t2");
  assert.deepEqual(world.runs, [], "a copy does not change the shown space");
  press(view, `folder-new-${key(DOCS)}`);
  assert.deepEqual(world.runs, [["space.new", { folder: DOCS, machine: "" }]]);
  assert.ok(drawn(view).found.has("space-docs"), "the + button does not fold its folder");
  console.log("ok  open, copy and new");
}

{
  const view = open();
  drawn(view);
  drag(view, label(DOCS), label(APP));
  assert.deepEqual(order(), ["docs", "app", "tree"], "a label moves its folder up");
  drag(view, label(DOCS), "space-session-t1");
  assert.deepEqual(order(), ["app", "tree", "docs"], "and down, on a row of the other folder");
  drag(view, "space-session-t2", "space-session-t1");
  assert.deepEqual(order(), ["app", "tree", "docs"], "a row stays in its folder");
  assert.ok(drawn(view).found.has("space-docs"), "a drag folds nothing");
  console.log("ok  drag");
}

{
  const view = open();
  const point = (terminal) => at(view, `space-session-${terminal}`).on.on_hover(true, cx);
  const title = () => at(view, "title-card-app");
  view.hover.cardFor = "app";
  assert.deepEqual(title().texts, ["Fix the login"], "the card shows the title of the session, not the repository again");
  point("t4");
  assert.deepEqual(title().texts, ["Claude Code"], "the title follows the pointer in a space with more sessions");
  press(view, "space-copy-app:name");
  assert.equal(world.clipboard, "Claude Code");
  at(view, "title-room-card-app").on.on_size_change({ width: 300 }, cx);
  title().on.on_size_change({ width: 200 }, cx);
  assert.equal(title().calls.loop, undefined, "a title that fits stays still");
  title().on.on_size_change({ width: 500 }, cx);
  assert.equal(title().calls.loop[1].to, -200, "a long title moves until its end shows");
  console.log("ok  card title");
}

{
  const view = open();
  at(view, "space-session-t2").on.on_hover(true, cx);
  assert.ok(![...drawn(view).found.keys()].some((id) => id.startsWith("title-")), "a title in the list never moves");
  view.git[key(APP)] = { ...git(APP), base: "origin/main", baseBehind: 3 };
  view.hover.cardFor = "app";
  const { found, texts } = drawn(view);
  assert.ok(texts.includes("3 behind origin/main"));
  assert.ok(![...found.keys()].some((id) => id.startsWith("space-pull-")), "the card has no pull button");
  console.log("ok  card base");
}

const idle = () => new Promise((resolve) => setTimeout(resolve, 5));
{ // The machine list: no question while the window is hidden, and a redraw only for another list.
  let asked = 0, machines = [];
  world.hc = async () => { asked++; return { code: 0, stdout: JSON.stringify({ machines }) }; };
  const view = open();
  await idle();
  const look = async () => { const before = [asked, cx.redraws]; cx.timers[15000](cx); await idle(); return [asked - before[0], cx.redraws - before[1]]; };
  assert.deepEqual(await look(), [1, 0], "the same list");
  machines = [{ name: "vps", state: "connected" }];
  assert.deepEqual(await look(), [1, 1], "a new machine");
  assert.ok(drawn(view).found.has("machine-vps"));
  world.window = { active: false, visible: false };
  assert.deepEqual(await look(), [0, 0], "a hidden window");
  world.window = undefined;
  machines = [{ name: "vps", state: "unreachable" }];
  assert.deepEqual(await look(), [1, 1], "a machine that went away");
  world.hc = undefined;
  console.log("ok  machine list");
}

{ // Git: a redraw only for another answer, and the default branch is asked for one time.
  const calls = [];
  let ahead = "0\t0", base = 0;
  world.exec = async (_command, args) => {
    calls.push(args.join(" "));
    const ok = (stdout) => ({ code: 0, stdout, stderr: "" });
    if (args.includes("--show-toplevel")) return ok(`${APP}\n`);
    if (args.includes("--git-common-dir")) return ok(`${APP}/.git\n`);
    if (args[0] === "symbolic-ref") return ok("refs/heads/main\n");
    if (args.includes("origin/HEAD")) return ok("origin/main\n");
    return args.at(-1) === "HEAD...origin/main" ? { code: base, stdout: "0\t2", stderr: "" } : ok(ahead);
  };
  const view = open();
  const look = async () => { const before = [calls.length, cx.redraws]; view.refreshGit([key(APP)], cx); await idle(); return [calls.length - before[0], cx.redraws - before[1]]; };
  assert.deepEqual(await look(), [6, 1], "the first answer");
  assert.equal(view.git[key(APP)].base, "origin/main");
  assert.deepEqual(await look(), [5, 0], "the same answer");
  ahead = "1\t0";
  assert.deepEqual(await look(), [5, 1], "a new commit");
  assert.equal(view.git[key(APP)].ahead, 1);
  base = 128;
  assert.deepEqual(await look(), [5, 1], "the default branch is gone");
  base = 0;
  assert.deepEqual(await look(), [6, 1], "its name is asked for again");
  world.exec = undefined;
  console.log("ok  git checks");
}
