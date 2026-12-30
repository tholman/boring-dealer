// Monte Carlo: 25 cards face up in a grid of five by five, and a stock. Two
// cards of one rank that touch, corners too, are taken away together, as many
// pairs as you like. Then the cards close up, along the rows from the top left,
// and the stock fills the places left over. Won when every card is gone.
//
// Layout: tableau (25 piles of one card or none, along the rows), stock (1,
// its top is the last card), discard (1 pile, removed cards, ignored).
//
// Cards never pass each other, so they stay in the order they were dealt in: a
// position is which are left, and which places of the grid are full. Closing up
// when it changes nothing isn't a move.
//
// Pairs taken between two closings can go in any order, so only one order is
// tried: the pair whose first place is furthest on goes first. A new pair then
// starts before every hole there is, which the holes themselves say. Only a
// table that came with holes in it has to allow any pair until it closes up.

import { monteCarloBits } from './bits.ts';
import { BitSearch } from '../../search/bit-search.ts';
import { inWasm } from '../../search/wasm.ts';
import { monteCarloWasm } from './wasm.ts';
import { NO_CARD, RANK, formatCard, type Card } from '../../cards/cards.ts';
import { dealing, empty, pack } from '../../cards/deck.ts';
import { checkGroups, checkPack, readGroup, type Layout } from '../../cards/layout.ts';
import { pile } from '../../cards/step.ts';
import type { Game, Weights } from '../../game.ts';
import { Hasher } from '../../math/hash.ts';
import { MoveList } from '../../math/order.ts';

export type MonteCarloGroup = 'tableau' | 'stock' | 'discard';
export type MonteCarloLayout = Layout<MonteCarloGroup>;

export interface MonteCarloState {
  grid: Uint8Array; // 25 cards, NO_CARD where there is none
  stock: Uint8Array; // top last
  stockLen: number;
  left: number; // cards in all
  any: boolean; // the table came with these holes: pairs may start after one
  /** What undo needs of each closing up: the grid and the stock before it. */
  past: { grid: Uint8Array; stockLen: number; any: boolean }[];
}

export const SIDE = 5;
const CELLS = SIDE * SIDE;
/** Every pair of places that touch, the first before the second, in order. */
export const TOUCHING: readonly (readonly [number, number])[] = Array.from({ length: CELLS }, (_, a) => {
  const x = a % SIDE;
  const after = [x < SIDE - 1 ? a + 1 : CELLS, x > 0 ? a + SIDE - 1 : CELLS, a + SIDE, x < SIDE - 1 ? a + SIDE + 1 : CELLS];
  return after.filter((b) => b < CELLS).map((b) => [a, b] as const);
}).flat();

// Move: the two places, the first | the second << 5, or CLOSE.
// Undo token: the move, plus the two cards (<< 10, << 16).
const CLOSE = 1023;

/** What a position costs: the sum of these. Lower is nearer to a win. */
export interface MonteCarloScore {
  /** A card left. */
  left: number;
  /** A pair that touches (taken off). */
  pair: number;
  /** A hole in the grid. */
  hole: number;
}
// Found by a machine, on deals no test uses.
const SCORE: MonteCarloScore = { left: 52, pair: 4, hole: 20 };
const WEIGHTS: Weights = { score: 1, depth: 6, tries: 2, patience: 300, shake: 108 };

export function monteCarlo(): Game<MonteCarloState, MonteCarloGroup> {
  const maxMoves = TOUCHING.length + 1;
  const hasher = new Hasher();
  const list = new MoveList(maxMoves);
  const pairs = (s: MonteCarloState) => TOUCHING.filter(([a, b]) => s.grid[a] !== NO_CARD && s.grid[b] !== NO_CARD && RANK[s.grid[a]!] === RANK[s.grid[b]!]);
  const inGrid = (s: MonteCarloState): number => s.left - s.stockLen;
  /** Would closing up change anything? Not when what's left lies in the first places, with nothing to add. */
  const loose = (s: MonteCarloState): boolean => (s.stockLen > 0 ? inGrid(s) < CELLS : s.grid.subarray(0, s.left).includes(NO_CARD));

  const game: Game<MonteCarloState, MonteCarloGroup> = {
    id: 'monte-carlo',
    groups: ['tableau', 'stock', 'discard'],
    stock: { to: 'tableau', count: CELLS, closes: true },
    maxMoves,
    maxStates: 20_000,
    grading: { by: 'player', cuts: [0.55, 0.9] },
    search: inWasm(monteCarloWasm(SCORE, WEIGHTS), BitSearch),
    bits: monteCarloBits(SCORE),

    /** Along the rows, face up; the rest is the stock. */
    ...dealing(pack(), (d) => {
      const tableau = Array.from({ length: CELLS }, () => [d.next(true)]);
      return { tableau, stock: [d.rest(false)], discard: empty(1) };
    }),

    load(layout: MonteCarloLayout): MonteCarloState {
      checkGroups(layout, game.groups);
      const tableau = readGroup(layout, 'tableau', CELLS);
      const stock = readGroup(layout, 'stock', 1)[0]!;
      checkPack([...tableau, stock, readGroup(layout, 'discard', 1)[0]!], 1);
      if (tableau.some((p) => p.cards.length > 1)) throw new Error('boring-dealer: a place in the grid holds one card');
      const grid = Uint8Array.from(tableau, (p) => p.cards[0] ?? NO_CARD);
      const full = grid.filter((c) => c !== NO_CARD).length;
      return { grid, stock: Uint8Array.from(stock.cards), stockLen: stock.cards.length, left: full + stock.cards.length, any: grid.subarray(0, full).includes(NO_CARD), past: [] };
    },

    moves(s, out, at) {
      const hole = s.any ? CELLS : (s.grid.indexOf(NO_CARD) + CELLS + 1) % (CELLS + 1); // none: past the end
      for (const [a, b] of pairs(s)) if (a < hole) list.add(a | (b << 5), 0);
      if (loose(s)) list.add(CLOSE, 1);
      return list.writeTo(out, at);
    },

    play(s, m) {
      const { grid } = s;
      if (m === CLOSE) {
        s.past.push({ grid: grid.slice(), stockLen: s.stockLen, any: s.any });
        s.any = false;
        const cards = grid.filter((c) => c !== NO_CARD);
        grid.fill(NO_CARD);
        grid.set(cards);
        for (let i = cards.length; i < CELLS && s.stockLen > 0; i++) grid[i] = s.stock[--s.stockLen]!;
        return m;
      }
      const [a, b] = [m & 31, (m >>> 5) & 31];
      const token = m | (grid[a]! << 10) | (grid[b]! << 16);
      grid[a] = grid[b] = NO_CARD;
      s.left -= 2;
      return token;
    },

    undo(s, t) {
      if (t === CLOSE) {
        const { grid, stockLen, any } = s.past.pop()!;
        s.any = any;
        s.grid.set(grid);
        s.stockLen = stockLen;
        return;
      }
      s.grid[t & 31] = (t >>> 10) & 63;
      s.grid[(t >>> 5) & 31] = (t >>> 16) & 63;
      s.left += 2;
    },

    won: (s) => s.left === 0,

    weights: WEIGHTS,
    score: (s) => SCORE.left * s.left - SCORE.pair * pairs(s).length + SCORE.hole * (CELLS - inGrid(s)),

    hash(s, out) {
      hasher.begin(6).addRange(s.grid, 0, CELLS).add(s.stockLen * 2 + Number(s.any)).end(out);
    },

    steps(_, m, out) {
      out.push(m === CLOSE ? { type: 'deal' } : { type: 'remove', piles: [pile('tableau', m & 31), pile('tableau', (m >>> 5) & 31)] });
    },

    dump(s) {
      const name = (c: Card) => (c === NO_CARD ? '--' : formatCard(c)).padStart(3);
      const rows = Array.from({ length: SIDE }, (_, r) => Array.from(s.grid.subarray(r * SIDE, (r + 1) * SIDE), name).join(' '));
      return `${rows.join('\n')}\nstock left: ${s.stockLen}`;
    },
  };
  return game;
}
