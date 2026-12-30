// The public input: a position as named groups of piles, cards bottom first.
// Groups are the same words for every game (tableau, stock, waste, foundation,
// cell, reserve); each game's docs list the ones it reads.

import { card, parseCard, SUITS, type Card, type Suit } from './cards.ts';

/**
 * A card code (face up), `"10H"` / `"~KC"` (face down), or an object, face up
 * unless `faceUp: false` (card.toys' own cards fit this as they are).
 */
export type LayoutCard = number | string | { readonly rank: number; readonly suit: Suit; readonly faceUp?: boolean };

/**
 * A position: the piles of each group, bottom card first. `G` is the groups a
 * game reads, so a name it doesn't know is a type error. Leave out empty groups.
 */
export type Layout<G extends string = string> = { readonly [K in G]?: readonly (readonly LayoutCard[])[] };

/** A layout as a game deals it: every group there, cards as short names. */
export type Deal<G extends string = string> = { readonly [K in G]: string[][] };

/** One pile as the search wants it: card codes bottom first, and which are face up. */
export interface PileData {
  cards: Card[];
  up: boolean[];
}

export function readCard(c: LayoutCard): { card: Card; faceUp: boolean } {
  if (typeof c === 'number') {
    if (!(Number.isInteger(c) && c >= 0 && c < 52)) throw new Error(`boring-dealer: bad card code ${c}`);
    return { card: c, faceUp: true };
  }
  if (typeof c === 'string') return parseCard(c);
  const suit = SUITS.indexOf(c.suit);
  if (suit < 0 || !(c.rank >= 1 && c.rank <= 13)) throw new Error(`boring-dealer: bad card ${JSON.stringify(c)}`);
  return { card: card(c.rank, suit), faceUp: c.faceUp !== false };
}

/** Throws on a group the game doesn't read: a misspelt one would pass for empty. */
export function checkGroups(layout: Layout, groups: readonly string[]): void {
  for (const g of Object.keys(layout)) {
    if (!groups.includes(g)) throw new Error(`boring-dealer: no group "${g}" in this game, only ${groups.join(', ')}`);
  }
}

/**
 * The piles of one group. `count` checks how many there are (a missing group
 * reads as that many empty piles, so callers can leave out empty ones).
 */
export function readGroup(layout: Layout, group: string, count: number): PileData[] {
  const piles = layout[group];
  if (piles !== undefined && piles.length !== count) {
    throw new Error(`boring-dealer: expected ${count} ${group} piles, got ${piles.length}`);
  }
  const out: PileData[] = [];
  for (let i = 0; i < count; i++) {
    const cards: Card[] = [];
    const up: boolean[] = [];
    for (const c of piles?.[i] ?? []) {
      const r = readCard(c);
      cards.push(r.card);
      up.push(r.faceUp);
    }
    out.push({ cards, up });
  }
  return out;
}

/** Throws unless the piles hold exactly `decks` copies of every card. */
export function checkPack(piles: readonly PileData[], decks: number): void {
  const counts = new Uint8Array(52);
  for (const p of piles) for (const c of p.cards) counts[c]!++;
  for (let c = 0; c < 52; c++) {
    if (counts[c] !== decks) throw new Error(`boring-dealer: the layout holds ${counts[c]} of card ${c}, expected ${decks}`);
  }
}
