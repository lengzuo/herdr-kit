// Run: node ~/.config/herdr-app/mods/agents-id/main.test.mjs
// Presses the rows of the list in a stand-in for the Herdr window.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const world = { agents: [], terminals: [], spaces: [], shared: {}, runs: [], overlays: [], timers: [], storage: new Map() };
globalThis.world = world;
globalThis.localStorage = {
  getItem: (key) => world.storage.get(key) ?? null,
  setItem: (key, value) => world.storage.set(key, value),
  removeItem: (key) => world.storage.delete(key),
};

const states = new WeakMap();
const element = () => {
  const state = { id: null, on: {}, parts: [], calls: {} };
  const attach = (kid) => state.parts.push(typeof kid === "string" ? kid : states.get(kid));
  const proxy = new Proxy({}, {
    get: (_target, name) => (...args) => {
      state.calls[name] = args;
      if (name === "id") state.id = args[0];
      else if (name === "when") { if (args[0]) args[1](proxy); }
      else if (name === "child") attach(args[0]);
      else if (name === "children") args[0].forEach(attach);
      else if (name === "on_click" || name === "on_hover") state.on[name] = args[0];
      return proxy;
    },
  });
  states.set(proxy, state);
  return proxy;
};
const picture = (path) => { const el = element(); states.get(el).icon = path; return el; };
world.api = {
  "gpui-kit": { View: class {}, div: element, image: picture, svg: picture },
  "gpui-base": { v_flex: element, h_flex: element },
  herdr: {
    agents: () => world.agents, terminals: () => world.terminals, panes: () => world.agents, spaces: () => world.spaces,
    focused: () => ({ agent: "t41" }), run: (name, args) => world.runs.push([name, args]),
    theme: () => new Proxy({}, { get: (_target, name) => `#${name}` }), shared: (key) => world.shared[key], setShared: (key, value) => { world.shared[key] = value; },
    setAgentOrder: (order) => { world.order = order; }, openOverlay: (overlay) => world.overlays.push(overlay), closeOverlay() {},
    props: () => ({}), window: () => ({ platform: "macos" }), layout: () => ({ id: "sidebar", size: { px: world.width } }),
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
const { default: Agents } = await import("./main.js");

const cx = {
  notify() {}, stop_propagation() { cx.stopped = true; }, write_to_clipboard(text) { world.clipboard = text; },
  timer: { every() {}, after: (_ms, task) => world.timers.push(task) },
};
const claude = { name: "Claude Code", key: "claude", agent: true, icon: "icons/claude.svg" };
const agent = (address, tab, title, status, more = {}) => ({
  address, terminal: address, pane: `p-${address}`, tab, title, status, space: "app", space_name: "SmartTubeIOS", program: claude, seq: 1, ...more,
});

function open() {
  world.width = 268;
  world.shared = {};
  world.runs = [];
  world.overlays = [];
  world.timers = [];
  world.clipboard = null;
  world.spaces = [{ id: "app", tabs: ["a", "b", "c", "d"].map((id) => ({ id, name: "1", named: false })) }];
  world.agents = [
    agent("t41", "a", "✳ Group the sessions", "working", { focused: true }),
    agent("t40", "b", "✳ Clean the README", "idle"),
    agent("t2", "c", "✳ Claude Code", "idle"),
    agent("vps/t7", "d", "✳ Fix the server", "idle"),
  ];
  world.terminals = world.agents.map((a) => ({ ...a, state: "live" }));
  const view = new Agents();
  view.init({}, cx);
  return view;
}
function drawn(view) {
  const found = new Map();
  const walk = (state) => {
    if (typeof state === "string") return;
    if (state.id) { assert.ok(!found.has(state.id), `two elements have the id ${state.id}`); found.set(state.id, state); }
    state.parts.forEach(walk);
  };
  walk(states.get(view.render(cx)));
  return found;
}
const words = (state) => (typeof state === "string" ? [state] : state.parts.flatMap(words));
const icons = (state) => (typeof state === "string" ? [] : [state.icon, ...state.parts.flatMap(icons)].filter(Boolean));
const row = (view, address) => drawn(view).get(`ag-${address}`) ?? assert.fail(`${address} is not on screen`);
const path = (state, id) => {
  if (typeof state === "string") return null;
  if (state.id === id) return [state];
  for (const part of state.parts) { const found = path(part, id); if (found) return [...found, state]; }
  return null;
};
function press(view, id) {
  cx.stopped = false;
  for (const state of path(states.get(view.render(cx)), id) ?? assert.fail(`${id} is not on screen`)) {
    state.on.on_click?.({}, cx);
    if (cx.stopped) break;
  }
}

for (const sort of ["priority", "grouped"]) {
  const view = open();
  world.shared["agents.sort"] = sort;
  assert.deepEqual(words(row(view, "t41")).slice(0, 2), ["t41", "Group the sessions"]);
  assert.deepEqual(words(row(view, "t40")).slice(0, 2), ["t40", "Clean the README"]);
  assert.deepEqual(words(row(view, "t2")).slice(0, 2), ["t2", "Claude Code"], "no title yet: the program");
  assert.deepEqual(words(row(view, "vps/t7")).slice(0, 3), ["t7", "Fix the server", "vps"], "the machine has its own mark");
  assert.equal(icons(row(view, "t41"))[0], "icons/claude.svg", "the icon comes before the ID");
  assert.ok(!["t41", "t40", "t2", "vps/t7"].some((a) => words(row(view, a)).includes("SmartTubeIOS")), "no row names its folder");
  console.log(`ok  rows, ${sort}`);
}

{
  const view = open();
  press(view, "id-t40");
  assert.equal(world.clipboard, "hc-t40");
  assert.deepEqual(world.runs, [], "a copy does not open the agent");
  assert.ok(icons(row(view, "t40")).includes("mods/agents-id/check.svg"));
  assert.ok(!words(row(view, "t40")).includes("t40"));
  press(view, "id-vps/t7");
  assert.equal(world.clipboard, "hc-vps/t7", "a copy of a remote ID keeps the machine");
  world.timers[0](cx);
  assert.ok(!words(row(view, "vps/t7")).includes("t7"), "the first timer does not end the second check mark");
  world.timers[1](cx);
  assert.equal(words(row(view, "vps/t7"))[0], "t7");
  press(view, "ag-t40");
  assert.deepEqual(world.runs, [["pane.focus", { pane: "p-t40" }]]);
  console.log("ok  copy and open");
}

{
  const view = open();
  press(view, "ag-sort");
  assert.equal(world.overlays[0].mod, "agents-id", "the sort menu is the one of this mod");
  row(view, "t40").on.on_hover(true, cx);
  press(view, "pin-t40");
  assert.deepEqual(world.runs, [["terminal.pin", { terminal: "t40", pinned: true }]]);
  world.terminals.push({ address: "t50", parent: "t41", state: "live", status: "working", name: "tests", program: claude });
  assert.ok(words(drawn(view).get("sub-t50")).includes("tests"));
  press(view, "agent-fold-t41");
  assert.ok(!drawn(view).has("sub-t50"));
  world.width = 76;
  assert.deepEqual(words(row(view, "t41")), ["1"], "the narrow rail keeps its numbers");
  console.log("ok  sort, pin, sub-agents and rail");
}
