// Black Hole: the Ace of spades is the hole, and the other 51 cards lie in 17
// fans of three, all face up. The top card of a fan goes into the hole when its
// rank is one away from the last card there, King and Ace adjacent. No stock,
// and nothing goes onto a fan. Won when every card is in. By David Parlett.
//
// Layout: tableau (17 piles of up to 3 cards, bottom first), foundation (1
// pile, the hole: its last card is the top, and it starts with one).
//
// Suits never matter, so neither does which of two lone cards of a rank goes:
// a position is what is left of every fan of 2 or 3, how many lone cards there
// are of each rank, and the rank in the hole.
//
// Left out: playing a lone card while a taller fan offers the same rank. The
// taller fan's card does the same for the hole and uncovers one more, and the
// lone card can stand in for it later, so no win is lost and a search that runs
// dry is still a proof.
//
// Move: a fan 0..16 of 2 or 3 cards, or LONE + rank for a lone card. Undo
// tokens carry the fan, the card, and the rank it covered.

import { BitSearch } from '../../search/bit-search.ts';
import { inWasm } from '../../search/wasm.ts';
import { blackHoleBits, FANS, LONE, SIGN } from './bits.ts';
import { blackHoleWasm } from './wasm.ts';
import { RANK } from '../../cards/cards.ts';
import { dealing, pack } from '../../cards/deck.ts';
import { checkGroups, checkPack, readGroup, type Layout } from '../../cards/layout.ts';
import { moveStep, pile, type Step } from '../../cards/step.ts';
import type { Game } from '../../game.ts';
import { neighbours } from '../../math/build.ts';
import { Columns } from '../../math/columns.ts';
import { fmix, type Hash64 } from '../../math/hash.ts';

const HEIGHT = 3;

const MATCH = neighbours(true);

export type BlackHoleGroup = 'tableau' | 'foundation';
export type BlackHoleLayout = Layout<BlackHoleGroup>;

export interface BlackHoleState {
  cols: Columns;
  rank: number; // the last rank in the hole
  left: Uint8Array; // cards on the fans, by rank (index 1..13)
  lone: Uint8Array; // of them, the ones alone in their fan
  total: number; // cards on the fans
}

export function blackHole(): Game<BlackHoleState, BlackHoleGroup> {
  const game: Game<BlackHoleState, BlackHoleGroup> = {
    id: 'black-hole',
    groups: ['tableau', 'foundation'],
    maxMoves: FANS,
    maxStates: 50_000,
    grading: { by: 'search', cuts: [150, 350] },
    // Of equal scores the newest first: it goes deep, and all wins are 51 moves away.
    weights: { score: 1, depth: 0, newest: true },
    search: inWasm(blackHoleWasm, BitSearch),
    bits: blackHoleBits(),

    /** The Ace of spades to the hole, wherever the shuffle left it, then three cards to a fan. */
    ...dealing(pack(), (d) => {
      const cards = d.rest(true);
      const hole = cards.splice(cards.indexOf('AS'), 1);
      return { tableau: Array.from({ length: FANS }, (_, i) => cards.slice(i * HEIGHT, (i + 1) * HEIGHT)), foundation: [hole] };
    }),

    load(layout: BlackHoleLayout): BlackHoleState {
      checkGroups(layout, game.groups);
      const tableau = readGroup(layout, 'tableau', FANS);
      const hole = readGroup(layout, 'foundation', 1)[0]!;
      checkPack([...tableau, hole], 1);
      if (hole.cards.length === 0) throw new Error('black-hole: the hole starts with a card');
      const s: BlackHoleState = {
        cols: new Columns(FANS),
        rank: RANK[hole.cards[hole.cards.length - 1]!]!,
        left: new Uint8Array(14),
        lone: new Uint8Array(14),
        total: 0,
      };
      s.cols.load(tableau, false, HEIGHT);
      for (const { cards } of tableau) {
        for (const card of cards) s.left[RANK[card]!]!++;
        if (cards.length === 1) s.lone[RANK[cards[0]!]!]!++;
        s.total += cards.length;
      }
      return s;
    },

    // Fans of three, then of two, then lone cards.
    moves({ cols, rank, lone }, out, at) {
      const want = MATCH[rank]!;
      let n = at;
      let offered = 0;
      for (let size = HEIGHT; size > 1; size--) {
        for (let c = 0; c < FANS; c++) {
          if (cols.len[c] !== size) continue;
          const r = 1 << RANK[cols.top(c)]!;
          if (!(want & r)) continue;
          offered |= r;
          out[n++] = c;
        }
      }
      for (const r of [(rank % 13) + 1, ((rank + 11) % 13) + 1]) if (lone[r]! > 0 && !(offered & (1 << r))) out[n++] = LONE + r;
      return n - at;
    },

    play(s, m) {
      const { cols, lone } = s;
      const c = fanOf(s, m);
      const card = cols.pop(c);
      const r = RANK[card]!;
      if (cols.len[c] === 0) lone[r]!--;
      else if (cols.len[c] === 1) lone[RANK[cols.top(c)]!]!++;
      s.left[r]!--;
      s.total--;
      const token = c | (card << 5) | (s.rank << 11);
      s.rank = r;
      return token;
    },

    undo(s, token) {
      const { cols, lone } = s;
      const c = token & 31;
      const card = (token >> 5) & 63;
      if (cols.len[c] === 0) lone[RANK[card]!]!++;
      else if (cols.len[c] === 1) lone[RANK[cols.top(c)]!]!--;
      cols.push(c, card);
      s.left[RANK[card]!]!++;
      s.total++;
      s.rank = token >> 11;
    },

    /** No way round the ranks, whatever the fans allow (SIGN, in bits.ts), that ends on the bottom card of a fan. */
    dead({ cols, left, rank, total }) {
      if (total === 0) return false;
      let ends = 0;
      for (let c = 0; c < FANS; c++) if (cols.len[c]! > 0) ends |= 1 << (RANK[cols.at(c, 0)]! - 1);
      // Step j is between ranks j and j + 1 (step 0: King and Ace).
      let steps = 0;
      for (let k = 1; k <= 13; k++) steps += k & 1 ? left[k]! : -left[k]!;
      for (let j = 0; j < 13; j++) {
        if (j > 0) steps = 2 * left[j]! - steps;
        const twice = 2 * steps + ((SIGN[j]! >> (rank - 1)) & 1 ? -1 : 1);
        if (twice < -1) return true;
        if (twice === -1) ends &= SIGN[j]!;
      }
      return ends === 0;
    },

    won: (s) => s.total === 0,

    /**
     * Uneven neighbours leave ranks stranded, and tall fans hide cards. Tuned on
     * 300 deals; of 3,000 others, 86.5% won and 11.8% proven lost.
     */
    score({ cols, left }) {
      let sum = 0;
      for (let r = 1; r <= 13; r++) sum += 8 * Math.abs(left[r]! - left[(r % 13) + 1]!);
      for (let c = 0; c < FANS; c++) sum += cols.len[c] === 3 ? 3 : cols.len[c] === 2 ? 1 : 0;
      return sum;
    },

    hash({ cols, lone, rank }, out: Hash64) {
      let a = 0;
      let b = 0;
      let c = rank;
      for (let f = 0; f < FANS; f++) {
        const n = cols.len[f]! > 1 ? cols.len[f]! : 0;
        if (f < 13) a |= n << (2 * f);
        else b |= n << (2 * (f - 13));
      }
      for (let r = 1; r <= 8; r++) b |= lone[r]! << (5 + 3 * r);
      for (let r = 9; r <= 13; r++) c |= lone[r]! << (3 * r - 23);
      out.lo = fmix(a ^ fmix(b ^ fmix(c)));
      out.hi = fmix(c ^ fmix(a ^ fmix(b ^ 0x51ed27))) | 1;
    },

    steps(s, m, out: Step[]) {
      out.push(moveStep(pile('tableau', fanOf(s, m)), pile('foundation')));
    },

    dump: (s) => `${s.cols.dump()}\nhole: ${s.rank}`,
  };
  return game;
}

/** The fan a move takes from: for a lone card, the first that has it. */
function fanOf({ cols }: BlackHoleState, m: number): number {
  if (m < FANS) return m;
  for (let c = 0; c < FANS; c++) if (cols.len[c] === 1 && RANK[cols.top(c)] === m - LONE) return c;
  throw new Error('black-hole: no such lone card');
}
