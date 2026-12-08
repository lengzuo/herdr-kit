// The sessions (terminal panes) of each space, in the order the window shows
// them: tab order, then pane order. Kept free of app imports so it can be
// tested outside Herdr (see sessions.test.mjs).
//
// `spaces`: spaces(); `panes`: panes(). Mod panes have no terminal and no
// address an agent can use, so they are left out. A tab nobody named has only
// its position as a name ("2"), so it reads as "tab 2".
export function sessionsBySpace(spaces, panes) {
  const byTab = new Map();
  for (const p of panes) {
    if (!p.terminal) continue;
    let list = byTab.get(p.tab);
    if (!list) byTab.set(p.tab, (list = []));
    list.push(p);
  }
  const out = new Map();
  for (const s of spaces) {
    const sessions = [];
    for (const tab of s.tabs ?? []) {
      for (const p of byTab.get(tab.id) ?? []) {
        sessions.push({ terminal: p.terminal, pane: p.pane, tab: tab.named ? tab.name : `tab ${tab.name}`, program: p.program ?? null, title: p.title ?? "", status: p.status ?? null });
      }
    }
    out.set(s.id, sessions);
  }
  return out;
}

// What a click on an ID puts on the clipboard: the hc-address skill reads
// `hc-t6` as "use hc on terminal t6".
export const address = (terminal) => `hc-${terminal}`;
