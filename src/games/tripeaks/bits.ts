// TriPeaks packed. The peak cards left are a 28-bit mask, so "could go on the
// waste" is one AND with the deal's mask for the waste rank, and "uncovered" is
// one AND with the two cards below. As in Golf (golf.ts), two more integers
// count the peak cards left by rank, and the rank-chain bound is a few adds.
//
// Words: peaks left | stock cards left, waste rank << 6 | peak cards of odd
// rank | of even rank, with the number left in all << 24. The first two are
// the key; the counts follow from them.

import { NO_CARD, RANK } from '../../cards/cards.ts';
import type { TriPeaksState } from './rules.ts';
import { neighbours } from '../../math/build.ts';
import type { BitGame } from '../../bit-game.ts';
import { lowBit } from '../../bits/words.ts';
import { COUNTS, EVEN, LEFT, ODD, short } from '../../bits/ranks.ts';

const PEAK = 28;
const DRAW = 28;
/** By which of the three tops are left: 5 for each. */
const STANDING = [0, 5, 5, 10, 5, 10, 10, 15];

export function tripeaksBits(covers: Int32Array, row: (i: number) => number): BitGame<TriPeaksState> {
  const MATCH = neighbours(true);
  // The two cards that card i helps to cover, as the masks that must be clear
  // to free them. All ones where there is no such card: that only clears with
  // the last card, which has no rival to be ordered against.
  const parentA = new Int32Array(PEAK).fill(-1);
  const parentB = new Int32Array(PEAK).fill(-1);
  for (let i = 0; i < PEAK; i++) {
    for (let j = 0; j < PEAK; j++) {
      if (!(covers[j]! & (1 << i))) continue;
      if (parentA[i] === -1) parentA[i] = covers[j]!;
      else parentB[i] = covers[j]!;
    }
  }
  /** How soon to try card i when it frees none << 8 | i; each card it frees is 10 sooner. */
  const entry = Int32Array.from({ length: PEAK }, (_, i) => ((20 + row(i)) << 8) | i);
  const FREES = 10 << 8;
  // Fixed for a deal.
  const rank = new Uint8Array(PEAK);
  const fits = new Int32Array(14); // peak cards that go on this waste rank
  const drawn = new Uint8Array(64); // by stock cards left, as are the next two
  const stockOdd = new Int32Array(64);
  const stockEven = new Int32Array(64);
  let stockCards = 0;

  return {
    words: 4,
    keyWords: 2,

    load(s, p, q) {
      let left = 0;
      let odd = 0;
      let even = 0;
      fits.fill(0);
      for (let i = 0; i < PEAK; i++) {
        if (s.card[i] === NO_CARD) continue;
        const r = RANK[s.card[i]!]!;
        rank[i] = r;
        if (s.removed & (1 << i)) continue;
        left |= 1 << i;
        odd += ODD[r]!;
        even += EVEN[r]! + (1 << LEFT);
        for (let w = 1; w <= 13; w++) if (MATCH[w]! & (1 << r)) fits[w]! |= 1 << i;
      }
      stockCards = s.stock.length;
      for (let i = 0; i < stockCards; i++) {
        const r = RANK[s.stock[i]!]!;
        drawn[i + 1] = r;
        stockOdd[i + 1] = stockOdd[i]! + ODD[r]!;
        stockEven[i + 1] = stockEven[i]! + EVEN[r]!;
      }
      p[q] = left;
      p[q + 1] = s.stockLen | (s.wasteRank << 6);
      p[q + 2] = odd;
      p[q + 3] = even;
      return true;
    },

    moves(p, q, out, at) {
      const left = p[q]!;
      const x = p[q + 1]!;
      const waste = x >>> 6;
      let n = at;
      for (let f = left & fits[waste]!; f !== 0; f &= f - 1) {
        const i = lowBit(f);
        if (left & covers[i]!) continue;
        const after = left ^ (1 << i);
        let e = entry[i]!;
        if ((after & parentA[i]!) === 0) e -= FREES;
        if ((after & parentB[i]!) === 0) e -= FREES;
        let j = n++;
        for (; j > at && out[j - 1]! > e; j--) out[j] = out[j - 1]!;
        out[j] = e;
      }
      for (let i = at; i < n; i++) out[i] = (out[i]! & 31) | (waste << 8);
      if (x & 63) out[n++] = DRAW | (waste << 8);
      return n - at;
    },

    play(p, q, m) {
      const i = m & 255;
      const stock = p[q + 1]! & 63;
      if (i === DRAW) {
        p[q + 1] = (stock - 1) | (drawn[stock]! << 6);
        return;
      }
      const r = rank[i]!;
      p[q]! ^= 1 << i;
      p[q + 1] = stock | (r << 6);
      p[q + 2]! -= ODD[r]!;
      p[q + 3]! -= EVEN[r]! + (1 << LEFT);
    },

    dead(p, q) {
      const x = p[q + 1]!;
      const stock = x & 63;
      const waste = x >>> 6;
      const odd = p[q + 2]!;
      const even = p[q + 3]! & COUNTS;
      const allOdd = odd + stockOdd[stock]! + ODD[waste]!;
      const allEven = even + stockEven[stock]! + EVEN[waste]!;
      // King and Ace are neighbours, and both in the odd word: its two ends.
      return (
        short(allEven + (allEven << 4) + (allOdd >>> 24) + ((allOdd & 15) << 24), odd) || short(allOdd + (allOdd >>> 4), even)
      );
    },

    won: (p, q) => p[q] === 0,

    score: (p, q) => (p[q + 3]! >>> LEFT) + stockCards - (p[q + 1]! & 63) + STANDING[p[q]! & 7]!,

    key(p, q, out, at) {
      out[at] = p[q]!;
      out[at + 1] = p[q + 1]!;
    },
  };
}
