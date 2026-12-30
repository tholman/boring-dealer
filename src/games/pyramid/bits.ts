// Pyramid packed. The pyramid cards left are a 28-bit mask. Cards enter the
// waste in one fixed order, so the waste is a mask too: of the 24 stock cards,
// first dealt lowest, its top the highest bit.
//
// A waste card whose partners have all left the pyramid never leaves, and
// shuts in everything under it. The Game leaves those out of its key; here
// they go as soon as it happens, so the waste is always just the cards that
// could still leave, and the masks are the key as they stand.
//
// Words: pyramid left | waste | stock cards dealt, and for each pair of ranks
// (A-Q, 2-J, .. 6-7) how many of its lower rank are in play, 4 bits a pair
// from bit 8 | pyramid left again, sorted by pair of ranks.
//
// dead() asks, for each pair of ranks, whether the stock and waste hold enough
// partners for the pyramid cards that can't pair with each other. How many
// can't is fixed for the deal by which are left (8 cards at most), so the
// sorted mask looks it up in a table. Then whether the cards left hold each
// other in: locked() in rules.ts, here a few steps over masks of slots.

import { NO_CARD, RANK } from '../../cards/cards.ts';
import type { PyramidState } from './rules.ts';
import type { BitGame } from '../../bit-game.ts';
import { highBit, lowBit, popcount } from '../../bits/words.ts';

const N = 28;
const STOCK = 24;
const PAIRS = 6;
const KING = 13;
const SIGN = 1 << 31;

const LEFT = 0;
const WASTE = 1;
const COUNTS = 2;
const SORTED = 3;

const DRAW = 0;
const PP = 1;
const PW = 2;
const KP = 3;
const KW = 4;
const mv = (kind: number, a: number, b: number) => kind | (a << 4) | (b << 9);

/** Slots with a card on them: slot i of row r (from 0) lies under i + r + 1 and i + r + 2. */
function covered(x: number): number {
  const b = x >>> 2;
  const c = x >>> 3;
  const d = x >>> 4;
  const e = x >>> 5;
  const f = x >>> 6;
  return (
    (((x >>> 1) | b) & 0x1) | ((b | c) & 0x6) | ((c | d) & 0x38) | ((d | e) & 0x3c0) | ((e | f) & 0x7c00) | ((f | (x >>> 7)) & 0x1f8000)
  );
}

/** Whether x has at least n bits set, for small n. */
function atLeast(x: number, n: number): boolean {
  while (--n > 0) x &= x - 1;
  return x !== 0;
}

/** `related[i]`: the slots that can't be exposed at the same time as slot i. */
export function pyramidBits(related: Int32Array): BitGame<PyramidState> {
  // Fixed for a deal.
  const rank = new Uint8Array(N);
  const slotsOf = new Int32Array(14); // by rank
  const sortedBit = new Int32Array(N);
  const stockRank = new Uint8Array(STOCK);
  const stockOf = new Int32Array(14); // by rank
  const partners = new Int32Array(STOCK + 1); // pyramid slots a stock card pairs with; a King's never run out
  const frees = new Int32Array(N); // whom a pyramid card can be paired with, once open; a King itself
  const coming = new Int32Array(STOCK + 1); // whom the undealt stock can, by cards dealt
  let total = 0;
  // By pair of ranks: where it sits in the sorted mask, and by which are left,
  // how many of the lower rank | of the higher << 4 need a stock card.
  const shift = new Uint8Array(PAIRS);
  const size = new Uint8Array(PAIRS);
  const need = new Uint8Array(PAIRS << 8);
  const most = new Uint8Array(256); // scratch: most pairs among these cards
  const free = new Uint8Array(8); // scratch: whom a card can pair with

  /** Drops the waste cards at and below the highest of `stuck`. */
  function cut(waste: number, stuck: number): number {
    const x = waste & stuck;
    if (x === 0) return waste;
    const keep = 32 - Math.clz32(x);
    return (waste >>> keep) << keep;
  }

  /** Stock card i goes to the waste. */
  const drop = (left: number, waste: number, i: number) => ((left | SIGN) & partners[i]! ? waste | (1 << i) : 0);

  /** Pyramid card i goes. */
  function take(p: Int32Array, q: number, i: number): void {
    const left = p[q]! ^ (1 << i);
    const r = rank[i]!;
    p[q] = left;
    p[q + SORTED]! ^= sortedBit[i]!;
    if (r !== KING && (left & slotsOf[r]!) === 0) p[q + WASTE] = cut(p[q + WASTE]!, stockOf[KING - r]!);
  }

  /** One pair of ranks r and 13 - r fewer in play. */
  function paired(p: Int32Array, q: number, r: number): void {
    p[q + COUNTS]! -= 1 << (4 + 4 * (r < 7 ? r : KING - r));
  }

  /** The cards left can't all go, even in the easier game of rules.ts. `mates`: those with a partner to be had. */
  function locked(left: number, waste: number, mates: number): boolean {
    for (let seen = 0; ; ) {
      let open = left & ~covered(left) & ~seen;
      if (open === 0) return left !== 0;
      seen |= open;
      for (; open !== 0; open &= open - 1) mates |= frees[lowBit(open)]!;
      while (waste !== 0) {
        const top = highBit(waste);
        const its = partners[top]!;
        if (its >= 0) mates |= its; // no King
        if ((its & (seen | SIGN)) === 0) break;
        waste ^= 1 << top;
      }
      left &= ~(seen & mates);
      if (left === 0) return false;
    }
  }

  function fillNeed(g: number, slots: number[], low: number): void {
    const n = slots.length;
    for (let i = 0; i < low; i++) {
      free[i] = 0;
      for (let j = low; j < n; j++) if (!(related[slots[i]!]! & (1 << slots[j]!))) free[i]! |= 1 << j;
    }
    const lower = (1 << low) - 1;
    for (let x = 0; x < 1 << n; x++) {
      const a = x & lower;
      let best = 0;
      if (a !== 0 && a !== x) {
        const i = lowBit(a);
        const rest = x ^ (1 << i);
        best = most[rest]!;
        for (let c = x & free[i]!; c !== 0; c &= c - 1) best = Math.max(best, 1 + most[rest ^ (c & -c)]!);
      }
      most[x] = best;
      need[(g << 8) | x] = (popcount(a) - best) | ((popcount(x ^ a) - best) << 4);
    }
  }

  return {
    words: 4,
    keyWords: 2,

    load(s, p, q) {
      const undealt = s.stockLen - s.dealt;
      total = s.wasteLen + undealt;
      if (total > STOCK) return false;
      slotsOf.fill(0);
      stockOf.fill(0);
      for (let i = 0; i < N; i++) {
        rank[i] = s.slots[i] === NO_CARD ? 0 : RANK[s.slots[i]!]!;
        if (s.mask & (1 << i)) slotsOf[rank[i]!]! |= 1 << i;
      }
      let counts = 0;
      let at = 0;
      sortedBit.fill(0);
      for (let g = 0; g < PAIRS; g++) {
        const r = g + 1;
        const slots: number[] = [];
        for (let x = slotsOf[r]!; x !== 0; x &= x - 1) slots.push(lowBit(x));
        const low = slots.length;
        for (let x = slotsOf[KING - r]!; x !== 0; x &= x - 1) slots.push(lowBit(x));
        shift[g] = at;
        size[g] = (1 << slots.length) - 1;
        fillNeed(g, slots, low);
        for (const i of slots) sortedBit[i] = 1 << at++;
        // Both ranks lose a card at a time together. If they start unequal
        // they are never both down to one: count from 8, so it never shows.
        counts |= (s.inPlay[r] === s.inPlay[KING - r] ? s.inPlay[r]! : 8 + s.inPlay[r]!) << (8 + 4 * g);
      }
      for (let i = 0; i < total; i++) {
        const r = RANK[i < s.wasteLen ? s.waste[i]! : s.stock[s.dealt + i - s.wasteLen]!]!;
        stockRank[i] = r;
        stockOf[r]! |= 1 << i;
        partners[i] = r === KING ? -1 : slotsOf[KING - r]!;
      }
      for (let i = 0; i < N; i++) frees[i] = rank[i] === 0 ? 0 : rank[i] === KING ? 1 << i : slotsOf[KING - rank[i]!]! & ~related[i]!;
      coming[total] = 0;
      for (let i = total - 1; i >= 0; i--) coming[i] = coming[i + 1]! | (partners[i]! < 0 ? 0 : partners[i]!);
      let waste = 0;
      for (let i = 0; i < s.wasteLen; i++) waste = drop(s.mask, waste, i);
      p[q + LEFT] = s.mask;
      p[q + WASTE] = waste;
      p[q + COUNTS] = s.wasteLen | counts;
      p[q + SORTED] = (1 << at) - 1;
      return true;
    },

    moves(p, q, out, at) {
      const left = p[q]!;
      const waste = p[q + WASTE]!;
      const open = left & ~covered(left);
      const top = waste === 0 ? 0 : stockRank[highBit(waste)]!;
      let n = at;
      if (top !== 0 && top !== KING) for (let x = open & slotsOf[KING - top]!; x !== 0; x &= x - 1) out[n++] = mv(PW, lowBit(x), 0);
      for (let x = open; x !== 0; ) {
        const i = lowBit(x);
        x &= x - 1; // the open slots after i
        const r = rank[i]!;
        if (r === KING) out[n++] = mv(KP, i, 0);
        else for (let y = x & slotsOf[KING - r]!; y !== 0; y &= y - 1) out[n++] = mv(PP, i, lowBit(y));
      }
      if (top === KING) out[n++] = mv(KW, 0, 0);
      if ((p[q + COUNTS]! & 31) < total) out[n++] = mv(DRAW, 0, 0);
      return n - at;
    },

    play(p, q, m) {
      const a = (m >>> 4) & 31;
      switch (m & 15) {
        case DRAW:
          p[q + WASTE] = drop(p[q]!, p[q + WASTE]!, p[q + COUNTS]!++ & 31);
          return;
        case PP:
          take(p, q, a);
          take(p, q, (m >>> 9) & 31);
          paired(p, q, rank[a]!);
          return;
        case PW:
          p[q + WASTE]! ^= SIGN >>> Math.clz32(p[q + WASTE]!);
          take(p, q, a);
          paired(p, q, rank[a]!);
          return;
        case KP:
          take(p, q, a);
          return;
        default:
          p[q + WASTE]! ^= SIGN >>> Math.clz32(p[q + WASTE]!);
      }
    },

    forced(p, q) {
      const waste = p[q + WASTE]!;
      const top = waste === 0 ? 0 : stockRank[highBit(waste)]!;
      if (top === KING) return mv(KW, 0, 0);
      const left = p[q]!;
      const open = left & ~covered(left);
      const kings = open & slotsOf[KING]!;
      let first = kings === 0 ? N : lowBit(kings);
      let move = kings === 0 ? -1 : mv(KP, first, 0);
      // Pairs of ranks down to one card each. (The test can mark a pair above
      // a true one too, so the loop looks again.)
      const counts = p[q + COUNTS]! >>> 8;
      const ones = counts ^ 0x111111;
      if (((ones - 0x111111) & ~ones & 0x888888) === 0) return move;
      let withWaste = -1;
      for (let r = 1; r <= PAIRS; r++) {
        if (((counts >>> (4 * r - 4)) & 15) !== 1) continue;
        const two = left & (slotsOf[r]! | slotsOf[KING - r]!);
        if (two === 0 || (open & two) !== two) continue;
        const i = lowBit(two);
        if (two === 1 << i) {
          if (top === r || top === KING - r) withWaste = mv(PW, i, 0);
        } else if (i < first) {
          first = i;
          move = mv(PP, i, highBit(two));
        }
      }
      return move >= 0 ? move : withWaste;
    },

    won: (p, q) => p[q] === 0,

    dead(p, q) {
      const sorted = p[q + SORTED]!;
      const stock = p[q + WASTE]! | ((1 << total) - (1 << (p[q + COUNTS]! & 31)));
      for (let g = 0; g < PAIRS; g++) {
        const x = need[(g << 8) | ((sorted >>> shift[g]!) & size[g]!)]!;
        if (x === 0) continue;
        if (x & 15 && !atLeast(stock & stockOf[KING - 1 - g]!, x & 15)) return true;
        if (x > 15 && !atLeast(stock & stockOf[g + 1]!, x >>> 4)) return true;
      }
      return locked(p[q]!, p[q + WASTE]!, coming[p[q + COUNTS]! & 31]!);
    },

    score: (p, q) => 4 * popcount(p[q]!) + 3 * popcount(p[q + WASTE]!),

    key(p, q, out, at) {
      const dealt = p[q + COUNTS]! & 31;
      out[at] = p[q]! | (dealt << 28);
      out[at + 1] = p[q + WASTE]! | ((dealt >>> 4) << 24);
    },
  };
}
