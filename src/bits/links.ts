// Which card sits on which, for games that build down in alternating colours
// (Klondike, FreeCell). A moved card has only two possible parents, so a link
// is one bit in one of two lanes. Four words from p[w]: the cards on their
// lower parent, black then red, and the cards on their upper parent.
//
// Yukon keeps two bits a card with a third meaning (home), and Scorpion one
// bit (a single parent), so they have their own.

import { NONE, parentOf } from './lanes.ts';
import { getByte, setByte } from './words.ts';

/** The card `id` is linked to, or NONE. */
export function linkOf(p: Int32Array, w: number, id: number): number {
  const bit = 1 << id;
  const at = w + (id >> 5);
  if (p[at]! & bit) return parentOf(id);
  return p[at + 2]! & bit ? parentOf(id) | 1 : NONE;
}

/** Links `id` to `on`, one of its two parents. */
export function link(p: Int32Array, w: number, id: number, on: number): void {
  p[w + 2 * (on & 1) + (id >> 5)]! |= 1 << id;
}

/** Drops the link of `id`, if it has one, and returns what it was linked to, or NONE. */
export function unlink(p: Int32Array, w: number, id: number): number {
  const bit = 1 << id;
  const at = w + (id >> 5);
  if (p[at]! & bit) {
    p[at]! ^= bit;
    return parentOf(id);
  }
  if (p[at + 2]! & bit) {
    p[at + 2]! ^= bit;
    return parentOf(id) | 1;
  }
  return NONE;
}

/** Column c's top is now `id`: in the bytes from p[tops], and in the two lanes of tops at p[open]. */
export function setTop(p: Int32Array, tops: number, open: number, c: number, id: number): void {
  const old = getByte(p, tops, c);
  if (old !== NONE) p[open + (old >> 5)]! ^= 1 << old;
  if (id !== NONE) p[open + (id >> 5)]! ^= 1 << id;
  setByte(p, tops, c, id);
}
