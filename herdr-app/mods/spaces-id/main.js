// Workspace spaces under a label for each folder, grouped by machine when more than
// one is known. A label folds its folder. A row is one session: its status, the title
// it gives itself and its terminal ID (a click copies `hc-<id>`). Click a row to switch,
// right-click for its menu, drag a row in its folder or a label to reorder.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, Popup } from "gpui-base";
import { spaces, machines, panes, terminals, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout, settings, home } from "herdr";
import { sessionsBySpace, sessionName, address } from "./sessions.js";
import { folderGroups, orderOf, moveGroup, movesTo, urgent, rowTitle } from "./groups.js";
import { newHover, enterRow, leaveRow, enterCard, leaveCard, openDue, closeDue, press } from "./hover.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const SESSION_H = 30;
const LABEL_H = 30;
const FOLDER_GAP = 10;
// A title too long for the card moves to its end and back: a base time, and more for each hidden pixel.
const ROLL_MS = 2400;
const ROLL_MS_PER_PX = 45;
// A press on an ID button must not also select or drag its space. The row
// acts on mouse-up, so the button marks its press and the row skips that one.
const CHIP_PRESS_MS = 1500;
// The pointer rests this long on a space before its card opens.
const CARD_OPEN_MS = 500;
// With a card already open, the next row's card follows the pointer at once.
const CARD_NEXT_MS = 120;
// Time to cross from the row to its card before the card closes.
const CARD_CLOSE_MS = 300;
// A release clears a press this long after it, when no row took it.
const PRESS_END_MS = 80;
// The card's left edge meets the row's right edge: it opens beside the sidebar.
const CARD_ANCHOR = "left_center";

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}
const RAIL_CELL = 32;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const tilde = (path, on) => (!on && path && (path === home() || path.startsWith(`${home()}/`)) ? `~${path.slice(home().length)}` : path);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs at a time each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;
const DEFAULT_BRANCH_MS = 600000;
const sameData = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

export default class Spaces extends View {
  init(_props, cx) {
    this.sessions = new Map(); // space id -> its terminal panes, set by ordered()
    this.copied = null; // the terminal whose ID was just copied
    this.copies = 0;
    this.chipPress = 0;
    this.pointed = {}; // space id -> the terminal of the session row the pointer was on last
    this.widths = {}; // a title that can move -> its text width and the room for it
    this.hover = newHover(); // which space card is open (hover.js)
    this.git = {}; // where() -> { name, branch, ahead, behind, tracked, base, baseAhead, baseBehind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.defaults = new Map(); // repo -> { name, at }: its default branch on the remote
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.scroll = ScrollHandle.new(); // the list's position: the active space is brought into view through it
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.machines = [];
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    try { this.closed = new Set(JSON.parse(localStorage.getItem("folders.closed") ?? "[]")); } catch { this.closed = new Set(); }
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => { if (window()?.visible !== false) this.refreshMachines(cx); });
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      let found;
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) found = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      if (!found || sameData(found, this.machines)) return;
      this.machines = found;
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      const before = { ...this.git };
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      if (!sameData(before, this.git)) cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      // The remote's default branch (origin/main), for the card.
      // One run at a time: a place never holds more than two exec slots.
      const repoKey = JSON.stringify([on, repo]);
      const main = await this.defaultBranch(repoKey, { cwd, on });
      const sides = main ? await exec("git", ["rev-list", "--left-right", "--count", `HEAD...${main}`], { cwd, on }) : null;
      if (sides && sides.code !== 0) this.defaults.delete(repoKey);
      const [baseAhead, baseBehind] = sides?.code === 0 ? sides.stdout.trim().split(/\s+/).map(Number) : [null, null];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, tracked: counts.code === 0, base: main, baseAhead, baseBehind, repo: repoKey, linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  async defaultBranch(repoKey, options) {
    const known = this.defaults.get(repoKey);
    if (known && Date.now() - known.at < DEFAULT_BRANCH_MS) return known.name;
    const head = await exec("git", ["rev-parse", "--abbrev-ref", "origin/HEAD"], options);
    const name = head.code === 0 ? head.stdout.trim() : "";
    if (!/^origin\/.+/.test(name) || name === "origin/HEAD") return null;
    this.defaults.set(repoKey, { name, at: Date.now() });
    return name;
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // The folders in order, each with its spaces. The order of the spaces in the window
  // follows the list, so that the next space is the next row.
  ordered() {
    const sp = spaces(), ps = panes();
    this.sessions = sessionsBySpace(sp, ps, new Map(terminals().filter((x) => x.name).map((x) => [x.address, x.name])));
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null, machine: w.machine ?? null, cwd: place(w, ps) }));
    this.groups = folderGroups(list, home());
    // Until git has answered for every place, a worktree looks like a folder of its own.
    if (list.every((r) => !r.cwd || where(r.w, ps) in this.git)) this.keepOrder(sp);
    return this.groups
      .map((group) => ({ ...group, rows: group.rows.filter((r) => this.shown.has(r.w.id)) }))
      .filter((group) => group.rows.length);
  }

  // An attempted write can lose a sync conflict: allow the echo to settle before retrying.
  keepOrder(sp) {
    const order = sp.map((w) => w.id);
    const target = orderOf(this.groups);
    const moves = movesTo(order, target);
    if (!moves.length) {
      this.ordering = null;
      return;
    }
    const key = JSON.stringify([order, target, machines()]);
    if (this.ordering?.key === key && !this.orderingDue(Date.now())) return;
    const machineOf = new Map(sp.map((w) => [w.id, w.machine ?? null]));
    this.ordering = { key, at: Date.now(), machines: [...new Set(moves.map((m) => machineOf.get(m.id)))] };
    for (const move of moves) run("space.move", move);
  }

  // The children of the list for these folders: a label, then its rows. `active` marks
  // the child that stands for the shown space.
  sections(groups, t, collapsed) {
    if (collapsed) return groups.flatMap((group) => group.rows.map((r) => ({ el: this.compact(r, t), active: r.w.active })));
    return groups.flatMap((group, n) => {
      const closed = this.closed.has(group.key);
      const label = { el: this.label(group, n === 0, closed, t), active: closed && group.rows.some((r) => r.w.active) };
      return [label, ...(closed ? [] : group.rows.map((r) => ({ el: this.row(r, group, t), active: r.w.active })))];
    });
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed) {
    const groups = this.ordered();
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    let before = 0;
    const remote = [...new Set([...groups.map(g => g.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) {
      if (loading(null) && !groups.length) return [loadingRow(null)];
      const drawn = this.sections(groups, t, collapsed);
      this.activeAt = drawn.findIndex(d => d.active);
      return drawn.map(d => d.el);
    }
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = this.sections(groups.filter((g) => g.machine === m), t, collapsed);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.blocked).tooltip("Agents stop when you disconnect. Click for the fix.")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) { before += 1; return [head]; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      const items = [cell(head), ...guidance, ...(folded ? [] : mine.length ? mine.map(d => d.el) : [loading(m) ? loadingRow(m) : cell(empty)])];
      const first = folded ? -1 : mine.findIndex(d => d.active);
      if (first >= 0) this.activeAt = before + 1 + guidance.length + first;
      before += items.length;
      return items;
    });
  }

  // The terminal's ID as a button: a click copies `hc-<id>` for an agent prompt.
  idChip(terminal, t) {
    const copied = this.copied === terminal;
    const green = t.ansi2;
    return h_flex()
      .id(`space-term-${terminal}`)
      .flex_none()
      .min_w(34)
      .h(20)
      .px(5)
      .items_center()
      .justify_center()
      .rounded(5)
      .border_1()
      .border_color(copied ? green + "73" : t.border)
      .bg(copied ? green + "29" : t.raised)
      .text_size(11)
      .font_family(settings().font_family)
      .text_color(copied ? green : t.muted)
      .cursor_pointer()
      .when(!copied, el => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .tooltip(`Copy ${address(terminal)}`)
      .on_mouse_down("left", () => { this.chipPress = Date.now(); })
      .on_click((_e, cx) => {
        cx.write_to_clipboard(address(terminal));
        const mine = ++this.copies;
        this.copied = terminal;
        cx.notify();
        cx.timer.after(1500, (cx) => {
          if (mine !== this.copies) return;
          this.copied = null;
          cx.notify();
        });
      })
      .child(copied ? svg("mods/spaces-id/check.svg").size(11).flex_none() : terminal);
  }

  // The same marks as the Agents list. A shell reports no status: its icon takes the place.
  mark(status, program, t) {
    const cell = h_flex().size(14).flex_none().items_center().justify_center();
    if (status === "working") return cell.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900));
    if (status === "blocked") return cell.rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).child("!");
    if (status === "idle") return cell.child(div().size(7).rounded(4).border(1.5).border_color(t.idle ?? t.dim));
    if (status) return cell.child(div().size(7).rounded(4).bg(tone(t, status)));
    const pic = icon(program, 12, t.dim);
    return pic ? cell.child(pic) : cell;
  }

  sessionLine(w, s, linked, many, t) {
    return h_flex()
      .id(`space-session-${s.terminal}`)
      .h(SESSION_H)
      .flex_none()
      .gap(8)
      .items_center()
      .on_mouse_down("left", () => { this.pressedPane = many ? s.pane : null; })
      .on_hover((hovered, cx) => {
        if (!hovered || this.pointed[w.id] === s.terminal) return;
        this.pointed[w.id] = s.terminal;
        if (this.hover.cardFor === w.id) cx.notify();
      })
      .child(this.mark(s.status, s.program, t))
      .when(linked, (el) => el.child(svg("mods/workspace-chrome/branch.svg").size(12).flex_none().text_color(t.dim)))
      .child(div().flex_1().min_w(0).truncate().text_color(w.active ? t.foreground : t.muted).child(rowTitle(w, sessionName(s), many)))
      .child(this.idChip(s.terminal, t));
  }

  toggleFolder(key, cx) {
    if (!this.closed.delete(key)) this.closed.add(key);
    localStorage.setItem("folders.closed", JSON.stringify([...this.closed]));
    cx.notify();
  }

  // Where a dragged folder lands: above this one when it comes from below, else after it.
  landing(group) {
    if (this.over !== group.key || this.pressed === group.key) return null;
    const at = (key) => this.groups.findIndex((g) => g.key === key);
    const from = at(this.pressed);
    if (from === -1) return null;
    return from > at(group.key) ? "above" : "below";
  }

  hoverFolder(group, cx) {
    const source = this.groups.find((g) => g.key === this.pressed);
    if (!source || source.machine !== group.machine || this.over === group.key) return;
    this.over = group.key;
    cx.notify();
  }

  dropFolder(group) {
    const from = this.pressed;
    const target = orderOf(moveGroup(this.groups, from, group.key));
    for (const move of movesTo(spaces().map((s) => s.id), target)) run("space.move", move);
  }

  release() {
    this.pressed = null;
    this.over = null;
  }

  label(group, first, closed, t) {
    const statuses = group.rows.flatMap((r) => (this.sessions.get(r.w.id) ?? []).map((s) => s.status));
    const count = group.rows.reduce((n, r) => n + Math.max(1, (this.sessions.get(r.w.id) ?? []).length), 0);
    const status = urgent(statuses);
    const landing = this.landing(group);
    const holds = closed && group.rows.some((r) => r.w.active);
    const path = tilde(group.path, group.machine);
    return h_flex()
      .id(`folder-${group.key}`)
      .relative()
      .h(LABEL_H)
      .mt(first ? 0 : FOLDER_GAP)
      .flex_none()
      .pl(8)
      .pr(4)
      .gap(8)
      .items_center()
      .rounded(8)
      .text_size(11.5)
      .cursor_pointer()
      .when(holds, (el) => el.bg(t.selected))
      .when(!holds, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === group.key && this.over !== group.key, (el) => el.opacity(0.5))
      .when(landing === "above" || (landing === "below" && closed), (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(landing === "above", (line) => line.top(0))
          .when(landing === "below", (line) => line.bottom(0)),
      ))
      .on_mouse_down("left", (_e, cx) => {
        this.pressed = group.key;
        this.over = group.key;
        if (press(this.hover)) cx.notify();
      })
      .on_mouse_move((_e, cx) => this.hoverFolder(group, cx))
      .on_mouse_up("left", (_e, cx) => {
        if (this.pressed === group.key) this.toggleFolder(group.key, cx);
        else if (this.over === group.key) this.dropFolder(group);
        this.release();
        cx.notify();
      })
      .child(h_flex().size(14).flex_none().items_center().justify_center()
        .child(svg(`mods/workspace-chrome/chevron-${closed ? "right" : "down"}.svg`).size(11).text_color(t.dim)))
      .child(div().flex_none().max_w(150).truncate().text_size(13).font_bold().text_color(t.foreground).child(group.name))
      .child(div().flex_none().text_color(t.dim).child(String(count)))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(path))
      .when(closed && Boolean(status) && status !== "idle", (el) => el.child(this.mark(status, null, t)))
      .child(h_flex()
        .id(`folder-new-${group.key}`)
        .size(22).flex_none().items_center().justify_center().rounded(6).text_color(t.dim)
        .hover((s) => s.bg(t.raised).text_color(t.foreground))
        .tooltip(`New space in ${path}`)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => run("space.new", { folder: group.path, machine: group.machine ?? "" }))
        .child(svg("mods/workspace-chrome/plus.svg").size(12)));
  }

  // The card's open state lives here, not in a HoverCard: a click on the card
  // (copy) redraws the list, and the card must stay open through that.
  hoverRow(id, hovered, cx) {
    const h = this.hover;
    if (!hovered) {
      this.closeCardSoon(leaveRow(h, id), cx);
      return;
    }
    const wait = h.cardFor === null ? CARD_OPEN_MS : CARD_NEXT_MS;
    const ticket = enterRow(h, id);
    if (ticket === null) return;
    cx.timer.after(wait, (cx) => { if (openDue(h, ticket, id, this.pressed !== null)) cx.notify(); });
  }

  closeCardSoon(ticket, cx) {
    if (ticket === null) return;
    cx.timer.after(CARD_CLOSE_MS, (cx) => { if (closeDue(this.hover, ticket)) cx.notify(); });
  }

  // How far the branch is from the remote's default branch, as old as the last fetch.
  baseText(g) {
    if (g.baseBehind === null) return `Not compared with ${g.base}`;
    if (g.baseBehind === 0) return `Level with ${g.base} at the last fetch`;
    return `${g.baseBehind} behind ${g.base}`;
  }

  // A value on the card: a click copies `raw` and shows a check for a moment.
  // No tooltip: a click hides a tooltip, which reads as the card flickering.
  copyValue(id, raw, shown, t) {
    const key = `card:${id}`;
    const done = this.copied === key;
    return h_flex()
      .id(`space-copy-${id}`)
      .flex_1().min_w(0).gap(6).items_center().px(4).rounded(4)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        cx.write_to_clipboard(raw);
        const mine = ++this.copies;
        this.copied = key;
        cx.notify();
        cx.timer.after(1500, (cx) => {
          if (mine !== this.copies) return;
          this.copied = null;
          cx.notify();
        });
      })
      .child(shown)
      // The icon's place is always there, so a click moves no text: the copy icon turns into a check.
      .child(svg(done ? "mods/spaces-id/check.svg" : "mods/spaces-id/copy.svg").size(11).flex_none().text_color(done ? t.ansi2 : t.dim));
  }

  // The title of the card: the one of the session row under the pointer.
  cardTitle(w, mine) {
    const s = mine.find((one) => one.terminal === this.pointed[w.id]) ?? mine[0];
    return s ? rowTitle(w, sessionName(s), mine.length > 1) : w.name;
  }

  measured(id, part) {
    return ({ width }, cx) => {
      const px = width / (settings().zoom || 1);
      const known = (this.widths[id] ??= {});
      if (known[part] === px) return;
      known[part] = px;
      cx.notify();
    };
  }

  rollingTitle(id, title) {
    const { text = 0, room = Infinity } = this.widths[id] ?? {};
    const hidden = Math.ceil(text - room);
    return h_flex()
      .id(`title-room-${id}`)
      .flex_1().min_w(0).overflow_hidden()
      .on_size_change(this.measured(id, "room"))
      .child(div()
        .id(`title-${id}`)
        .relative().flex_none().whitespace_nowrap()
        .on_size_change(this.measured(id, "text"))
        .when(hidden > 0, (el) => el.loop("left", { from: 0, to: -hidden, period: ROLL_MS + hidden * ROLL_MS_PER_PX }))
        .child(title));
  }

  // What the row has no room for: the full title, repo, branch, base and
  // folder. Popup draws it above the window, so it can be wider than the sidebar.
  card(w, g, mine, t) {
    const key = this.at[w.id] ?? JSON.stringify([w.machine ?? null, w.folder]);
    const [on, cwd] = JSON.parse(key);
    const mono = settings().font_family;
    const title = this.cardTitle(w, mine);
    const folder = tilde(cwd, on);
    const field = (label, value) => h_flex().gap(8).items_start()
      .child(div().w(52).flex_none().text_color(t.muted).child(label))
      .child(value);
    const text = (value) => div().flex_1().min_w(0).whitespace_normal().child(value);
    const code = (value) => text(value).font_family(mono).text_size(12);
    const copy = (id, raw, shown) => this.copyValue(`${w.id}:${id}`, raw, shown, t);
    const onBranch = g && g.branch !== "(detached)";
    return v_flex()
      .id(`space-card-body-${w.id}`)
      .on_hover((hovered, cx) => {
        if (hovered) enterCard(this.hover);
        else this.closeCardSoon(leaveCard(this.hover), cx);
      })
      .w(380).p(16).gap(9).rounded(10)
      // Darker than the terminal behind it, with the focused pane's border color, so its edge is clear.
      .border_1().border_color(t.accent).bg(t.chrome).shadow_lg()
      .text_size(12.5).text_color(t.foreground)
      // A press on the card is not a press on the space under it.
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
      .child(h_flex().pb(3).ml(-4).child(copy("name", title, this.rollingTitle(`card-${w.id}`, title).text_size(14).font_bold())))
      .when(Boolean(g), (el) => el
        .child(field("Repo", copy("repo", g.name, h_flex().flex_1().min_w(0).gap(6).child(g.name).when(g.linked, (r) => r.child(div().text_color(t.muted).child("(worktree)"))))))
        .child(field("Branch", copy("branch", g.branch, code(g.branch)))))
      .when(Boolean(onBranch && g.base), (el) => el.child(field("Base", copy("base", this.baseText(g), text(this.baseText(g))))))
      .when(Boolean(on), (el) => el.child(field("Machine", copy("machine", on, text(on)))))
      .when(Boolean(folder), (el) => el.child(field("Folder", copy("folder", cwd, code(folder)))));
  }

  row({ w, i, g }, group, t) {
    const on = w.active;
    const mine = this.sessions.get(w.id) ?? [];
    const many = mine.length > 1;
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex(s => s.id === this.pressed);
    const lines = Math.max(1, mine.length);
    const landing = this.landing(group) === "below" && group.rows.at(-1).w.id === w.id;
    const line = v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(lines * SESSION_H)
      .flex_none()
      .justify_center()
      .rounded(8)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .when(landing, (el) => el.child(div().absolute().left(0).right(0).bottom(0).h(2).bg(t.accent)))
      .on_hover((hovered, cx) => this.hoverRow(w.id, hovered, cx))
      .on_mouse_down("left", (_e, cx) => {
        this.pressed = w.id;
        this.over = w.id;
        // A press selects or drags the space: its card gets out of the way.
        if (press(this.hover)) cx.notify();
      })
      .on_mouse_move((_e, cx) => {
        if (this.groups.some((other) => other.key === this.pressed)) {
          this.hoverFolder(group, cx);
          return;
        }
        const over = group.rows.some((r) => r.w.id === this.pressed) ? w.id : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = Date.now() - this.chipPress < CHIP_PRESS_MS ? null : this.pressed;
        const over = this.over;
        const pane = this.pressedPane;
        if (from !== null && from !== group.key && over === group.key) this.dropFolder(group);
        this.pressedPane = null;
        this.chipPress = 0;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
        } else if (from === w.id) pane ? run("pane.focus", { pane }) : run("space.select", { id: w.id });
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .children(mine.length
        ? mine.map((s) => this.sessionLine(w, s, Boolean(g?.linked), many, t))
        : [h_flex().h(SESSION_H).gap(8).items_center().child(this.mark(null, null, t))
          .child(div().flex_1().min_w(0).truncate().text_color(w.active ? t.foreground : t.muted).child(w.name))]);
    return Popup.new(`space-card-${w.id}`, line)
      .anchor(CARD_ANCHOR)
      .when(this.hover.cardFor === w.id, (el) => el.content(this.card(w, g, mine, t)));
  }

  compact({ w, i }, t) {
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => run("space.select", { id: w.id }))
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().absolute().right(5).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  render() {
    const t = theme();
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    const list = this.grouped(t, collapsed);
    // Bring the active space into view when it, or its place in the list, changes; a row already in view stays put.
    const active = sp.find(p => p.active)?.id;
    if (active !== this.revealed || this.activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = this.activeAt;
      if (this.activeAt >= 0) this.scroll.scroll_to_item(this.activeAt);
    }
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, el => el.pl(0).pr(0).justify_center())
        .when(!collapsed, el => el.child("Spaces"))
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        // A block above (another mod's) growing, or the window resizing, shrinks this list and can push the active space out.
        .on_size_change((_size, cx) => { if (this.activeAt >= 0) { this.scroll.scroll_to_item(this.activeAt); cx.notify(); } })
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; cx.notify(); })
        // A release outside the list reaches no row: without this, the press stays and no card opens again.
        // After the rows: a row reads the press in its own release.
        .on_window_mouse_up("left", (_e, cx) => cx.timer.after(PRESS_END_MS, (cx) => {
          if (this.pressed === null) return;
          this.pressed = null;
          this.over = null;
          cx.notify();
        }))
        .children(list));
  }
}
