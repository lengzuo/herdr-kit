// The folders of the Spaces list. Kept free of app imports so it can be tested
// outside Herdr (see groups.test.mjs).

const RANK = ["blocked", "done", "working", "idle"];

const base = (path) => path.replace(/[/\\]+$/, "").split(/[/\\]/).pop();

// A repository is one folder with all its worktrees and subfolders. Outside a
// repository, the folder is where the space is now.
function folderOf({ g, machine, cwd, home }) {
  if (!g) return { key: JSON.stringify([machine, cwd]), name: cwd === home ? "~" : base(cwd) || "~", path: cwd };
  const common = JSON.parse(g.repo)[1];
  return { key: g.repo, name: g.name, path: common.endsWith("/.git") ? common.slice(0, -5) : cwd };
}

// `rows`: { w, g, machine, cwd } in the order of the window. The folders come in the
// order of their first space; in a folder, the worktrees come last.
export function folderGroups(rows, home) {
  const groups = new Map();
  for (const row of rows) {
    const folder = folderOf({ ...row, home });
    if (!groups.has(folder.key)) groups.set(folder.key, { ...folder, machine: row.machine, rows: [] });
    groups.get(folder.key).rows.push(row);
  }
  for (const group of groups.values()) {
    group.rows = [...group.rows.filter((r) => !r.g?.linked), ...group.rows.filter((r) => r.g?.linked)];
  }
  return [...groups.values()];
}

export const orderOf = (groups) => groups.flatMap((group) => group.rows.map((r) => r.w.id));

// The folder `from` at the place of the folder `to`.
export function moveGroup(groups, from, to) {
  const source = groups.findIndex((g) => g.key === from);
  const target = groups.findIndex((g) => g.key === to);
  if (source === -1 || target === -1) return groups;
  const out = [...groups];
  out.splice(target, 0, out.splice(source, 1)[0]);
  return out;
}

// The `space.move` steps that turn `order` into `target`: each step counts the ones before it.
export function movesTo(order, target) {
  const now = [...order], moves = [];
  target.forEach((id, i) => {
    const from = now.indexOf(id);
    if (from === i) return;
    moves.push({ id, index: i + 1 });
    now.splice(i, 0, now.splice(from, 1)[0]);
  });
  return moves;
}

export const urgent = (statuses) => RANK.find((s) => statuses.includes(s)) ?? null;

// A name that a person gave the space wins over the title that the session gives itself.
export function rowTitle(space, title, many) {
  if (!space.named) return title;
  return many ? `${space.name} · ${title}` : space.name;
}
