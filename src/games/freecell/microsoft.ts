// Microsoft FreeCell's numbered deals, so "deal 11982" means here what it
// means everywhere: the C runtime's random numbers, picking from a pack
// ordered by rank, then clubs, diamonds, hearts, spades.

import { whole } from '../../check.ts';
import { card, type Card } from '../../cards/cards.ts';

/** Microsoft's suit order as indexes into SUITS. */
const MS_SUITS = [3, 2, 1, 0];

/** The cards of Microsoft deal `n` (1 to 2^31 - 1), in dealing order: `freecell().dealCards(microsoft(1))`. */
export function microsoft(n: number): Card[] {
  let state = whole('a Microsoft deal number', n, 1, 0x7fffffff);
  const cards = Array.from({ length: 52 }, (_, i) => card((i >> 2) + 1, MS_SUITS[i & 3]!));
  const out: Card[] = [];
  for (let left = 52; left > 0; left--) {
    state = (Math.imul(state, 214013) + 2531011) & 0x7fffffff;
    const pick = (state >>> 16) % left;
    out.push(cards[pick]!);
    cards[pick] = cards[left - 1]!;
  }
  return out;
}
