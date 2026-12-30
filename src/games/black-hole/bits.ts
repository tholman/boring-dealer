// Black Hole packed. Three words are the whole position, and so the key: what is
// left of each fan (2 bits, 0 for a lone card or none), how many lone cards
// there are of each rank (3 bits), and the rank in the hole. Two more count the
// cards left by rank, 4 bits each.
//
// Words: fans 0-12 | fans 13-16, lone cards of ranks 1-8 << 8 | lone cards of
// ranks 9-13, the hole << 28 | cards left of ranks 1-8 | of ranks 9-13.
//
// dead() is explained at SIGN.

import { RANK } from '../../cards/cards.ts';
import type { BitGame } from '../../bit-game.ts';
import { neighbours } from '../../math/build.ts';
import type { BlackHoleState } from './rules.ts';

export const FANS = 17;
/** The move of a lone card, plus its rank. */
export const LONE = FANS - 1;

/**
 * How often each step between neighbouring ranks must be taken, if there is a
 * way through at all. The play is a walk round the 13 ranks that visits each
 * rank once for every card left of it, and a visit takes a step in and one out.
 * So the steps between r - 1 and r, and those between r and r + 1, add up to
 * twice the cards left of rank r. Going once round the circle (13 is odd) leaves
 * one answer for them all, give or take a half for where the walk starts and
 * ends. No step can be taken fewer than 0 times, so often there is no answer.
 *
 * Step j is between ranks j and j + 1, step 0 between King and Ace. SIGN[j] has
 * bit r - 1 set when starting on rank r takes a half from step j; ending there
 * then gives a half. For the other ranks it's the other way round.
 */
export const SIGN = Int32Array.from({ length: 13 }, (_, j) => {
  let bits = 0;
  for (let i = 0; i < 13; i++) if ((i - j + 26) % 13 & 1) bits |= 1 << i;
  return bits;
});

const HOLE = 28; // shift, 4 bits
const BELOW_HOLE = (1 << HOLE) - 1;
/** By fan: its word and shift. */
const FAN_WORD = Uint8Array.from({ length: FANS }, (_, c) => (c < 13 ? 0 : 1));
const FAN_SHIFT = Uint8Array.from({ length: FANS }, (_, c) => 2 * (c < 13 ? c : c - 13));
/** By rank: where its lone cards and its cards left are counted. */
const LONE_WORD = Uint8Array.from({ length: 14 }, (_, r) => (r < 9 ? 1 : 2));
const LONE_SHIFT = Uint8Array.from({ length: 14 }, (_, r) => (r === 0 ? 0 : r < 9 ? 5 + 3 * r : 3 * (r - 9)));
const LEFT_WORD = Uint8Array.from({ length: 14 }, (_, r) => (r < 9 ? 3 : 4));
const LEFT_SHIFT = Uint8Array.from({ length: 14 }, (_, r) => (r === 0 ? 0 : 4 * ((r - 1) & 7)));

/** Tall fans, by four fans' bits: 3 for each of three cards, 1 for each of two. */
const TALL = Uint8Array.from({ length: 256 }, (_, x) => {
  let sum = 0;
  for (let i = 0; i < 8; i += 2) sum += ((x >> i) & 3) === 3 ? 3 : ((x >> i) & 3) === 2 ? 1 : 0;
  return sum;
});

export function blackHoleBits(): BitGame<BlackHoleState> {
  const MATCH = neighbours(true);
  // Fixed for a deal: by fan << 2 | cards left, the rank on top; and by fan, its bottom card's bit.
  const top = new Uint8Array(FANS << 2);
  const bottom = new Int32Array(FANS);

  return {
    words: 5,
    keyWords: 3,

    load({ cols, rank, left, lone }, p, q) {
      p.fill(0, q, q + 5);
      p[q + 2] = rank << HOLE;
      for (let c = 0; c < FANS; c++) {
        const len = cols.len[c]!;
        for (let i = 0; i < len; i++) top[(c << 2) | (i + 1)] = RANK[cols.at(c, i)]!;
        bottom[c] = len > 0 ? 1 << (RANK[cols.at(c, 0)]! - 1) : 0;
        if (len > 1) p[q + FAN_WORD[c]!]! |= len << FAN_SHIFT[c]!;
      }
      for (let r = 1; r <= 13; r++) {
        p[q + LONE_WORD[r]!]! |= lone[r]! << LONE_SHIFT[r]!;
        p[q + LEFT_WORD[r]!]! |= left[r]! << LEFT_SHIFT[r]!;
      }
      return true;
    },

    moves(p, q, out, at) {
      const rank = p[q + 2]! >>> HOLE;
      const want = MATCH[rank]!;
      let n = at;
      let offered = 0;
      for (let size = 3; size > 1; size--) {
        for (let c = 0, x = p[q]!; c < FANS; c++, x >>>= 2) {
          if (c === 13) x = p[q + 1]!;
          if ((x & 3) !== size) continue;
          const r = 1 << top[(c << 2) | size]!;
          if (!(want & r)) continue;
          offered |= r;
          out[n++] = c;
        }
      }
      const up = rank === 13 ? 1 : rank + 1;
      const down = rank === 1 ? 13 : rank - 1;
      if (!(offered & (1 << up)) && (p[q + LONE_WORD[up]!]! >>> LONE_SHIFT[up]!) & 7) out[n++] = LONE + up;
      if (!(offered & (1 << down)) && (p[q + LONE_WORD[down]!]! >>> LONE_SHIFT[down]!) & 7) out[n++] = LONE + down;
      return n - at;
    },

    play(p, q, m) {
      let r = m - LONE;
      if (m >= FANS) {
        p[q + LONE_WORD[r]!]! -= 1 << LONE_SHIFT[r]!;
      } else {
        const w = q + FAN_WORD[m]!;
        const size = (p[w]! >>> FAN_SHIFT[m]!) & 3;
        r = top[(m << 2) | size]!;
        if (size === 3) {
          p[w]! -= 1 << FAN_SHIFT[m]!;
        } else {
          p[w]! -= 2 << FAN_SHIFT[m]!;
          const under = top[(m << 2) | 1]!;
          p[q + LONE_WORD[under]!]! += 1 << LONE_SHIFT[under]!;
        }
      }
      p[q + LEFT_WORD[r]!]! -= 1 << LEFT_SHIFT[r]!;
      p[q + 2] = (p[q + 2]! & BELOW_HOLE) | (r << HOLE);
    },

    dead(p, q) {
      const low = p[q + 3]!;
      const high = p[q + 4]!;
      if ((low | high) === 0) return false;
      const from = (p[q + 2]! >>> HOLE) - 1;
      let steps = 0;
      let need = 0x1fff; // ranks the last card can have
      for (let i = 0, x = low; i < 13; i++, x >>>= 4) {
        if (i === 8) x = high;
        steps += i & 1 ? -(x & 15) : x & 15;
      }
      for (let j = 0, x = low << 4; j < 13; j++) {
        // x: cards left of rank j in its low bits, from rank 1 on
        if (j > 0) steps = 2 * (x & 15) - steps;
        const twice = 2 * steps + ((SIGN[j]! >> from) & 1 ? -1 : 1);
        if (twice < -1) return true;
        if (twice === -1) need &= SIGN[j]!;
        x = j === 0 ? low : j === 8 ? high : x >>> 4;
      }
      if (need === 0x1fff) return false;
      // Any fan that still has its bottom card, or a lone card, of such a rank?
      for (let c = 0, x = p[q]!; c < FANS; c++, x >>>= 2) {
        if (c === 13) x = p[q + 1]!;
        if (x & 3 && bottom[c]! & need) return false;
      }
      for (let r = 1; r <= 13; r++) if ((need >> (r - 1)) & 1 && (p[q + LONE_WORD[r]!]! >>> LONE_SHIFT[r]!) & 7) return false;
      return true;
    },

    won: (p, q) => (p[q + 3]! | p[q + 4]!) === 0,

    score(p, q) {
      const a = p[q]!;
      const high = p[q + 4]!;
      let sum = TALL[a & 255]! + TALL[(a >>> 8) & 255]! + TALL[(a >>> 16) & 255]! + TALL[a >>> 24]! + TALL[p[q + 1]! & 255]!;
      let last = (high >>> 16) & 15; // Kings
      for (let i = 0, x = p[q + 3]!; i < 13; i++, x >>>= 4) {
        if (i === 8) x = high;
        const n = x & 15;
        sum += 8 * (n > last ? n - last : last - n);
        last = n;
      }
      return sum;
    },

    key(p, q, out, at) {
      out[at] = p[q]!;
      out[at + 1] = p[q + 1]!;
      out[at + 2] = p[q + 2]!;
    },
  };
}
