import { describe, expect, it } from 'vitest';
import { formatCard } from '../../cards/cards.ts';
import { pack } from '../../cards/deck.ts';
import type { Layout } from '../../cards/layout.ts';
import { mulberry32, shuffle } from '../../cards/rng.ts';
import type { Game } from '../../game.ts';
import { pyramid } from './rules.ts';
import { Solver } from '../../search/solve.ts';
import { checkBits, plain } from '../../../test/check-bits.ts';

/** The state `n` moves into a random game. */
function midGame<S>(game: Game<S>, seed: number, n: number): S {
  const rng = mulberry32(seed);
  const s = game.load(game.deal(seed));
  const out = new Int32Array(game.maxMoves);
  for (let i = 0; i < n; i++) {
    const count = game.moves(s, out, 0);
    if (count === 0) break;
    game.play(s, out[Math.floor(rng() ** 2 * count)]!);
  }
  return s;
}

/** Every card not in `piles`. */
const others = (piles: number[][]): number[] => pack().filter((c) => !piles.some((p) => p.includes(c)));
const text = (piles: number[][]): string[][] => piles.map((p) => p.map((c) => formatCard(c)));

/** A deal picked up part way through. */
function midDeal(seed: number): Layout {
  const s = midGame(pyramid(), seed, 3 + (seed % 25));
  const slots = Array.from({ length: 28 }, (_, i) => (s.mask & (1 << i) ? [s.slots[i]!] : []));
  const stock = Array.from(s.stock.subarray(s.dealt, s.stockLen)).reverse();
  const waste = Array.from(s.waste.subarray(0, s.wasteLen));
  return { tableau: text(slots), stock: text([stock]), waste: text([waste]), discard: text([others([...slots, stock, waste])]) };
}

/** Any cards anywhere: `spare` cards in the stock and waste, some discarded so ranks don't pair up evenly. */
function oddDeal(seed: number, spare: number): Layout {
  const cards = shuffle(pack(), seed);
  const held = 28 - (seed % 9);
  const slots = Array.from({ length: 28 }, (_, i) => (i < held ? [cards.pop()!] : []));
  const waste = cards.splice(0, seed % 7);
  const stock = cards.splice(0, spare - waste.length);
  return { tableau: text(slots), stock: text([stock]), waste: text([waste]), discard: text([cards]) };
}

describe('pyramid bits', () => {
  checkBits(pyramid(), { walks: 300, solves: 300, maxStates: 3_000 });
  describe('from mid-game', () => checkBits(pyramid(), { deal: midDeal, walks: 300, solves: 300, maxStates: 2_000 }));
  describe('from odd layouts', () => checkBits(pyramid(), { deal: (seed) => oddDeal(seed, 12 + (seed % 13)), walks: 300, solves: 300, maxStates: 2_000 }));

  it('leaves a stock and waste of over 24 cards to the game', () => {
    const game = pyramid();
    const layout = { ...oddDeal(8, 26) }; // 20 in the pyramid
    expect(game.bits!.load(game.load(layout), new Int32Array(4), 0)).toBe(false);
    expect(new Solver(game).solve(layout, { maxStates: 2_000 })).toEqual(new Solver(plain(game)).solve(layout, { maxStates: 2_000 }));
  });
});
