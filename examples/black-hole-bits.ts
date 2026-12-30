// Black Hole's packed twin: the same rules on two integers. The solver copies
// positions instead of undoing moves, and the position is its own exact key.
// checkBits() proves it plays like the game, move for move.
//
//   word 0: the hole's last rank, then 2 bits a fan for fans 0-7: cards left
//   word 1: 2 bits a fan for fans 8-16

import type { BitGame } from 'boring-dealer/kit';
import { RANK } from 'boring-dealer/kit';
import type { BlackHole } from './black-hole.ts';

const FANS = 17;
const WORD = Uint8Array.from({ length: FANS }, (_, fan) => (fan < 8 ? 0 : 1));
const SHIFT = Uint8Array.from({ length: FANS }, (_, fan) => (fan < 8 ? 4 + 2 * fan : 2 * (fan - 8)));
/** By rank: a bit for each rank that may follow it. */
const NEXT = Int32Array.from({ length: 14 }, (_, r) => (r === 0 ? 0 : (1 << ((r % 13) + 1)) | (1 << (((r + 11) % 13) + 1))));

export function blackHoleBits(): BitGame<BlackHole> {
  // Fixed for a deal: the rank on top of each fan, by how many cards it has left.
  const ranks = new Uint8Array(FANS * 4);

  return {
    words: 2,
    keyWords: 2,

    load(s, p, q) {
      p[q] = s.rank;
      p[q + 1] = 0;
      for (let fan = 0; fan < FANS; fan++) {
        const n = s.left[fan]!;
        if (n > 3) return false; // no room: the solver uses the game itself
        p[q + WORD[fan]!]! |= n << SHIFT[fan]!;
        for (let i = 1; i <= n; i++) ranks[fan * 4 + i] = RANK[s.fans[fan]![i - 1]!]!;
      }
      return true;
    },

    moves(p, q, out, at) {
      const next = NEXT[p[q]! & 15]!;
      let n = at;
      for (let size = 3; size > 0; size--) {
        for (let fan = 0; fan < FANS; fan++) {
          if (((p[q + WORD[fan]!]! >>> SHIFT[fan]!) & 3) === size && (next >>> ranks[fan * 4 + size]!) & 1) out[n++] = fan;
        }
      }
      return n - at;
    },

    play(p, q, fan) {
      const word = q + WORD[fan]!;
      const rank = ranks[fan * 4 + ((p[word]! >>> SHIFT[fan]!) & 3)]!;
      p[word]! -= 1 << SHIFT[fan]!;
      p[q] = (p[q]! & ~15) | rank;
    },

    won: (p, q) => p[q]! >>> 4 === 0 && p[q + 1] === 0,

    key(p, q, out, at) {
      out[at] = p[q]!;
      out[at + 1] = p[q + 1]!;
    },
  };
}
