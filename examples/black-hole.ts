// Your own game, written with the dealer's parts: Black Hole. The Ace of spades
// starts the hole, the other 51 cards lie in 17 fans of three, face up. The
// top card of any fan goes into the hole if its rank is one away from the last
// card there, King and Ace adjacent. Won when every card is in.
//
// This half is all a game needs: the dealer can now deal, solve, pick, grade and
// hint it. black-hole-bits.ts is the second half, only for speed.
//
// The dealer has this game built in too, as blackHole(), with a much smarter
// search: src/games/black-hole.

import type { Game, Layout } from 'boring-dealer/kit';
import { RANK, checkGroups, checkPack, dealing, fmix, moveStep, pack, pile, readGroup } from 'boring-dealer/kit';
import { blackHoleBits } from './black-hole-bits.ts';

export const FANS = 17;
export type BlackHoleGroup = 'tableau' | 'foundation';

/** Cards only ever leave the fans, so a position is how many each still holds, and the hole's last rank. */
export interface BlackHole {
  fans: number[][];
  left: number[];
  rank: number;
}

/** King and Ace are one apart. */
export const adjacent = (a: number, b: number): boolean => Math.abs(a - b) === 1 || Math.abs(a - b) === 12;

export function blackHole(): Game<BlackHole, BlackHoleGroup> {
  const top = (s: BlackHole, fan: number) => (s.left[fan]! > 0 ? RANK[s.fans[fan]![s.left[fan]! - 1]!]! : 0);
  const game: Game<BlackHole, BlackHoleGroup> = {
    id: 'black-hole',
    groups: ['tableau', 'foundation'],
    maxMoves: FANS,
    maxStates: 50_000,
    grading: { by: 'search', cuts: [17_000, 57_000] }, // measured by calibrate.ts

    // From a seed, or from cards in your own order. The Ace is dealt first whatever the shuffle says.
    ...dealing(pack(), (d) => {
      const cards = d.rest(true);
      const [hole] = cards.splice(cards.indexOf('AS'), 1);
      return { tableau: Array.from({ length: FANS }, (_, i) => cards.slice(i * 3, i * 3 + 3)), foundation: [[hole!]] };
    }),

    load(layout: Layout<BlackHoleGroup>) {
      checkGroups(layout, game.groups);
      const tableau = readGroup(layout, 'tableau', FANS);
      const hole = readGroup(layout, 'foundation', 1)[0]!;
      checkPack([...tableau, hole], 1);
      if (hole.cards.length === 0) throw new Error('black hole: the hole starts with a card');
      return { fans: tableau.map((p) => p.cards), left: tableau.map((p) => p.cards.length), rank: RANK[hole.cards.at(-1)!]! };
    },

    // A move is a fan's number. The best guess goes first: here, the fullest fan.
    moves(s, out, at) {
      let n = at;
      for (let size = 3; size > 0; size--) {
        for (let fan = 0; fan < FANS; fan++) if (s.left[fan] === size && adjacent(top(s, fan), s.rank)) out[n++] = fan;
      }
      return n - at;
    },

    // play() returns whatever undo() needs: the fan, and the rank that was covered.
    play(s, fan) {
      const token = fan | (s.rank << 8);
      s.rank = top(s, fan);
      s.left[fan]!--;
      return token;
    },
    undo(s, token) {
      s.left[token & 255]!++;
      s.rank = token >> 8;
    },

    won: (s) => s.left.every((n) => n === 0),

    // Two positions that play the same share a key; no others may.
    hash(s, out) {
      let [a, b] = [s.rank, 0];
      for (let fan = 0; fan < FANS; fan++) {
        if (fan < 8) a |= s.left[fan]! << (4 + 2 * fan);
        else b |= s.left[fan]! << (2 * (fan - 8));
      }
      out.lo = fmix(a) ^ fmix(b + 1);
      out.hi = fmix(a ^ (b << 9) ^ 0x51ed27) | 1;
    },

    steps: (_, fan, out) => void out.push(moveStep(pile('tableau', fan), pile('foundation'))),
    dump: (s) => `hole ${s.rank}, fans ${s.left.join(' ')}`,
    bits: blackHoleBits(),
  };
  return game;
}
