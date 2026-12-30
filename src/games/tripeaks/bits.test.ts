import { describe } from 'vitest';
import { formatCard, RANK } from '../../cards/cards.ts';
import { pack } from '../../cards/deck.ts';
import type { Layout } from '../../cards/layout.ts';
import { mulberry32 } from '../../cards/rng.ts';
import type { Game } from '../../game.ts';
import { tripeaks } from './rules.ts';
import { checkBits } from '../../../test/check-bits.ts';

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
  const s = midGame(tripeaks(), seed, 3 + (seed % 25));
  const columns = Array.from({ length: 28 }, (_, i) => (s.removed & (1 << i) ? [] : [s.card[i]!]));
  const stock = Array.from(s.stock.subarray(0, s.stockLen));
  // The pile's top is any card gone of the right rank.
  const gone = others([...columns, stock]);
  const top = gone.findIndex((c) => RANK[c] === s.wasteRank);
  gone.push(...gone.splice(top, 1));
  return { tableau: text(columns), stock: text([stock]), foundation: text([gone]) };
}

describe('tripeaks bits', () => {
  checkBits(tripeaks(), { walks: 300, solves: 300, maxStates: 5_000 });
  describe('from mid-game', () => checkBits(tripeaks(), { deal: midDeal, walks: 300, solves: 300, maxStates: 2_000 }));
});
