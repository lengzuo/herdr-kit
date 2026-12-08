// Run: node ~/.config/herdr-app/mods/spaces-id/hover.test.mjs
import assert from "node:assert/strict";
import { newHover, enterRow, leaveRow, enterCard, leaveCard, openDue, closeDue, press } from "./hover.js";

const opens = (s, id, ticket, pressed = false) => ticket !== null && openDue(s, ticket, id, pressed);

{ // The pointer comes onto a row from outside the list.
  const s = newHover();
  assert.equal(opens(s, "a", enterRow(s, "a")), true);
  assert.equal(s.cardFor, "a");
}
{ // Row a to row b, exit reported first.
  const s = newHover();
  enterRow(s, "a");
  const close = leaveRow(s, "a");
  const open = enterRow(s, "b");
  assert.equal(closeDue(s, close), false);
  assert.equal(opens(s, "b", open), true, "the card of b opens");
}
{ // Row a to row b, entry reported first: the regression. The late exit of a must not cancel b.
  const s = newHover();
  enterRow(s, "a");
  const open = enterRow(s, "b");
  assert.equal(leaveRow(s, "a"), null, "the exit of a row the pointer left takes no ticket");
  assert.equal(opens(s, "b", open), true, "the card of b opens");
}
{ // The card of a is open; the pointer goes to b in both orders: the card follows.
  for (const entryFirst of [true, false]) {
    const s = newHover();
    openDue(s, enterRow(s, "a"), "a", false);
    let open;
    if (entryFirst) { open = enterRow(s, "b"); leaveRow(s, "a"); }
    else { const close = leaveRow(s, "a"); open = enterRow(s, "b"); assert.equal(closeDue(s, close), false); }
    assert.equal(opens(s, "b", open), true);
    assert.equal(s.cardFor, "b");
  }
}
{ // From the row to its card, in both orders: the card stays.
  for (const cardFirst of [true, false]) {
    const s = newHover();
    openDue(s, enterRow(s, "a"), "a", false);
    let close;
    if (cardFirst) { enterCard(s); close = leaveRow(s, "a"); }
    else { close = leaveRow(s, "a"); enterCard(s); }
    assert.equal(closeDue(s, close), false);
    assert.equal(s.cardFor, "a");
    assert.equal(closeDue(s, leaveCard(s)), true, "it closes when the pointer leaves the card");
    assert.equal(s.cardFor, null);
  }
}
{ // The pointer leaves the row to the terminal: the card closes.
  const s = newHover();
  openDue(s, enterRow(s, "a"), "a", false);
  assert.equal(closeDue(s, leaveRow(s, "a")), true);
}
{ // The pointer crosses a row without a stop: no card.
  const s = newHover();
  const open = enterRow(s, "a");
  leaveRow(s, "a");
  assert.equal(opens(s, "a", open), false);
}
{ // A held button opens no card, and a press closes the open one.
  const s = newHover();
  assert.equal(opens(s, "a", enterRow(s, "a"), true), false);
  openDue(s, enterRow(s, "a"), "a", false);
  assert.equal(press(s), true);
  assert.equal(s.cardFor, null);
  assert.equal(press(s), false);
}
{ // The row of the open card reports an entry again: no second timer.
  const s = newHover();
  openDue(s, enterRow(s, "a"), "a", false);
  assert.equal(enterRow(s, "a"), null);
}
{ // Any order of entries and exits over three rows: the card is never for a row the pointer is not on.
  let seed = 7;
  const random = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let run = 0; run < 2000; run++) {
    const s = newHover();
    let at = null;
    for (let step = 0; step < 12; step++) {
      const to = ["a", "b", "c", null][random(4)];
      if (to === at) continue;
      const events = [];
      if (at !== null) { const from = at; events.push(() => { const t = leaveRow(s, from); return t === null ? null : () => closeDue(s, t); }); }
      if (to !== null) events.push(() => { const t = enterRow(s, to); return t === null ? null : () => openDue(s, t, to, false); });
      if (random(2)) events.reverse();
      const timers = events.map((e) => e()).filter(Boolean);
      for (const timer of timers) timer();
      at = to;
      assert.equal(s.cardFor, at, `run ${run} step ${step}: the card is for the row under the pointer`);
    }
  }
}
console.log("ok: hover");
