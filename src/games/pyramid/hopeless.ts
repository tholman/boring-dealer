// Proves a pyramid can't be cleared, without playing it, the way search/pairs.ts
// does for Klondike: which two facts can ever be true at the same time?
//
// The facts are few here. Each card is still there or gone, and so many cards of
// the stock are dealt. A card's row says what can be true together with it.
//
// To take a card off the waste, every card dealt after it must be gone. That is
// where two wishes get in each other's way, and what no count of cards sees.
//
// wasm/src/pyramid.rs is the same in Rust, and skips what hasn't changed.

import { RANK, type Card } from '../../cards/cards.ts';

const N = 28;

export interface PyramidDeal {
  readonly slots: ArrayLike<Card>;
  /** Bit i: slot i still holds its card. */
  readonly mask: number;
  /** Bits of the slots that cover a slot. */
  readonly cover: ArrayLike<number>;
  /** The stock and the waste, in the order they are dealt. */
  readonly stock: readonly Card[];
  /** How many of those are dealt. */
  readonly dealt: number;
}

export function hopeless({ slots, mask, cover, stock, dealt }: PyramidDeal): boolean {
  // Cards are numbered 0-27 in the pyramid, then the stock's.
  const cards = N + stock.length;
  const here = (x: number) => x;
  const gone = (x: number) => cards + x;
  const have = (d: number) => 2 * cards + d; // d cards of the stock are dealt
  const facts = have(stock.length) + 1;
  const ranks = Array.from({ length: cards }, (_, x) => (x < N ? (mask >> x) & 1 && RANK[slots[x]!]! : RANK[stock[x - N]!]!));
  const inPyramid = Array.from({ length: N }, (_, x) => x);
  const covers = (x: number) => inPyramid.filter((y) => (cover[x]! >> y) & 1);

  // A move needs some facts and makes some. What it takes, or deals, isn't so after it.
  const moves: { needs: number[]; makes: number[]; ends: number[] }[] = [];
  const take = (needs: number[], ...taken: number[]) => {
    if (ranks.at(taken[0]!)! + (taken.length > 1 ? ranks[taken[1]!]! : 0) !== 13) return;
    const open = taken.filter((x) => x < N).flatMap(covers).map(gone);
    moves.push({ needs: [...needs, ...open, ...taken.map(here)], makes: taken.map(gone), ends: taken.map(here) });
  };
  for (const x of inPyramid) {
    if (!ranks[x]) continue;
    take([], x);
    for (const y of inPyramid) if (y > x && ranks[y]) take([], x, y);
  }
  for (let d = dealt; d <= stock.length; d++) {
    const above: number[] = [];
    for (let x = N + d - 1; x >= N; x--) {
      take([have(d), ...above], x);
      for (const y of inPyramid) if (ranks[y]) take([have(d), ...above], y, x);
      above.push(gone(x));
    }
    if (d < stock.length) moves.push({ needs: [have(d)], makes: [have(d + 1)], ends: [have(d)] });
  }

  const start = [have(dealt), ...ranks.map((r, x) => (r ? here(x) : gone(x)))];
  const rows = Array.from({ length: facts }, () => new Uint8Array(facts));
  for (const f of start) for (const g of start) rows[f]![g] = 1;
  const can = moves.map(() => false); // pairs are only ever added: a move that can be made still can
  for (let news = true; news; ) {
    news = false;
    for (const [i, { needs, makes, ends }] of moves.entries()) {
      if (!(can[i] ||= needs.every((f) => needs.every((g) => rows[f]![g])))) continue;
      for (let g = 0; g < facts; g++) {
        if (makes.every((f) => rows[f]![g])) continue;
        if (!makes.includes(g) && (ends.includes(g) || !needs.every((f) => rows[f]![g]))) continue;
        for (const f of makes) {
          if (rows[f]![g]) continue;
          rows[f]![g] = rows[g]![f] = 1;
          news = true;
        }
      }
    }
  }
  return inPyramid.some((x) => inPyramid.some((y) => !rows[gone(x)]![gone(y)]));
}
