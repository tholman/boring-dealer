// Building: which card may follow which. Tableaus build down one rank, in
// alternating colours or in suit; single-pile games (Golf, TriPeaks) play a
// card one rank away from the pile's top.

import { RANK, RED, type Card } from '../cards/cards.ts';

/** `card` goes on `under` in alternating colours: one rank lower, the other colour. */
export const fitsAlternate = (card: Card, under: Card): boolean => RED[card] !== RED[under] && RANK[under] === RANK[card]! + 1;

/** `card` goes on `under` in suit: one rank lower, the same suit (a suit's codes run Ace to King). */
export const fitsSuit = (card: Card, under: Card): boolean => under === card + 1 && RANK[card] !== 13;

/**
 * Most cards one supermove can carry: what single moves through the free
 * space could do, (1 + free cells) * 2^(empty columns). Moving onto an empty
 * column, pass one empty column fewer.
 */
export const capacity = (freeCells: number, emptyColumns: number): number => (1 + freeCells) << emptyColumns;

/** NEIGHBOURS[r]: bit q set when rank q is one away from rank r (index 1..13; 0 has none). `wrap`: King and Ace are neighbours. */
export function neighbours(wrap: boolean): Int32Array {
  const out = new Int32Array(14);
  for (let r = 1; r <= 13; r++) {
    const up = r < 13 ? r + 1 : wrap ? 1 : 0;
    const down = r > 1 ? r - 1 : wrap ? 13 : 0;
    out[r] = (up ? 1 << up : 0) | (down ? 1 << down : 0);
  }
  return out;
}
