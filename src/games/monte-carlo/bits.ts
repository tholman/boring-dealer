// Monte Carlo packed. Cards stay in the order they were dealt in, so a
// position is which of them are left (two words) and which places of the grid
// are full (25 bits): the first cards left lie in those, and the rest are the
// stock. That is the key too. One bit more says pairs may start after a hole
// (any in rules.ts).

import type { MonteCarloScore, MonteCarloState } from './rules.ts';
import type { BitGame } from '../../bit-game.ts';
import { NO_CARD, RANK } from '../../cards/cards.ts';
import { lowBit, popcount } from '../../bits/words.ts';

const LOW = 0;
const HIGH = 1;
const FULL = 2;
const CELLS = 25;
const ALL = (1 << CELLS) - 1;
const CLOSE = 1023;
const ANY = 1 << CELLS;
const NOT_LEFT = 0b11110_11110_11110_11110_11110;
const NOT_RIGHT = 0b01111_01111_01111_01111_01111;

export function monteCarloBits(W: MonteCarloScore): BitGame<MonteCarloState> {
  // Fixed for a deal: the ranks, in order.
  const rank = new Uint8Array(64);
  // Scratch: which places have a card of each rank, and each place's card.
  const places = new Int32Array(14);
  const card = new Uint8Array(CELLS);

  const left = (p: Int32Array, q: number): number => popcount(p[q + LOW]!) + popcount(p[q + HIGH]!);
  /** The places full once the cards have closed up. */
  const closed = (n: number): number => (n < CELLS ? (1 << n) - 1 : ALL);

  /** Deals the first cards left onto the full places. */
  function read(p: Int32Array, q: number): void {
    places.fill(0);
    let low = p[q + LOW]!;
    let high = p[q + HIGH]!;
    for (let x = p[q + FULL]! & ALL; x !== 0; x &= x - 1) {
      let c: number;
      if (low !== 0) {
        c = lowBit(low);
        low &= low - 1;
      } else {
        c = 32 + lowBit(high);
        high &= high - 1;
      }
      card[lowBit(x)] = c;
      places[rank[c]!]! |= x & -x;
    }
  }

  return {
    words: 3,
    keyWords: 3,

    load(s, p, q) {
      const cards = [...s.grid.filter((c) => c !== NO_CARD), ...s.stock.subarray(0, s.stockLen).slice().reverse()];
      p.fill(0, q, q + 3);
      cards.forEach((c, i) => {
        rank[i] = RANK[c]!;
        p[q + (i < 32 ? LOW : HIGH)]! |= 1 << i;
      });
      s.grid.forEach((c, i) => {
        if (c !== NO_CARD) p[q + FULL]! |= 1 << i;
      });
      if (s.any) p[q + FULL]! |= ANY;
      return true;
    },

    moves(p, q, out, at) {
      read(p, q);
      const full = p[q + FULL]! & ALL;
      const first = p[q + FULL]! & ANY ? full : full & ~(full + 1); // the places before the first hole
      let n = 0;
      // Each place with the ones that touch it and come after it.
      for (let x = first; x !== 0; x &= x - 1) {
        const a = lowBit(x);
        const same = places[rank[card[a]!]!]!;
        const bit = 1 << a;
        const after = ((bit & NOT_RIGHT) << 1) | ((bit & NOT_LEFT) << 4) | (bit << 5) | ((bit & NOT_RIGHT) << 6);
        for (let y = same & after; y !== 0; y &= y - 1) out[at + n++] = a | (lowBit(y) << 5);
      }
      if (full !== closed(left(p, q))) out[at + n++] = CLOSE;
      return n;
    },

    play(p, q, m) {
      if (m === CLOSE) {
        p[q + FULL] = closed(left(p, q));
        return;
      }
      read(p, q);
      for (const place of [m & 31, (m >>> 5) & 31]) {
        const c = card[place]!;
        p[q + (c < 32 ? LOW : HIGH)]! ^= 1 << c;
        p[q + FULL]! ^= 1 << place;
      }
    },

    won: (p, q) => (p[q + LOW]! | p[q + HIGH]!) === 0,

    score(p, q) {
      read(p, q);
      let pairs = 0;
      for (let r = 1; r <= 13; r++) {
        const x = places[r]!;
        if ((x & (x - 1)) === 0) continue;
        pairs += popcount(x & ((x & NOT_RIGHT) << 1)) + popcount(x & ((x & NOT_LEFT) << 4)) + popcount(x & (x << 5)) + popcount(x & ((x & NOT_RIGHT) << 6));
      }
      return W.left * left(p, q) - W.pair * pairs + W.hole * (CELLS - popcount(p[q + FULL]! & ALL));
    },

    key(p, q, out, at) {
      out[at] = p[q + LOW]!;
      out[at + 1] = p[q + HIGH]!;
      out[at + 2] = p[q + FULL]!;
    },
  };
}
