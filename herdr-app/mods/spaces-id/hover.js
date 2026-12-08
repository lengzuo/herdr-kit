// Which space card is open, from the pointer's entries and exits. Kept free of app
// imports so it can be tested outside Herdr (see hover.test.mjs).
//
// Every entry and exit takes a new ticket; a timer acts only when its ticket is still
// the newest. The pointer going from one row to the next reports an entry and an exit
// in either order, so the exit of a row the pointer has already left takes no ticket:
// it would cancel the open timer of the row the pointer is on now.

export const newHover = () => ({ cardFor: null, rowHover: null, cardHover: false, tick: 0 });

// The ticket of the timer that opens this row's card, or null when it is open already.
export function enterRow(s, id) {
  s.rowHover = id;
  const ticket = ++s.tick;
  return s.cardFor === id ? null : ticket;
}

// The ticket of the timer that closes the card, or null when the pointer is on another row.
export function leaveRow(s, id) {
  if (s.rowHover !== id) return null;
  s.rowHover = null;
  return ++s.tick;
}

export function enterCard(s) {
  s.cardHover = true;
  s.tick++;
}

export function leaveCard(s) {
  s.cardHover = false;
  return ++s.tick;
}

export function openDue(s, ticket, id, pressed) {
  if (ticket !== s.tick || s.rowHover !== id || pressed) return false;
  s.cardFor = id;
  s.cardHover = false;
  return true;
}

export function closeDue(s, ticket) {
  if (ticket !== s.tick || s.cardFor === null) return false;
  if (s.cardHover || s.rowHover === s.cardFor) return false;
  s.cardFor = null;
  return true;
}

// A press selects or drags the space: its card goes. True when a card was open.
export function press(s) {
  s.tick++;
  const open = s.cardFor !== null;
  s.cardFor = null;
  s.cardHover = false;
  return open;
}
