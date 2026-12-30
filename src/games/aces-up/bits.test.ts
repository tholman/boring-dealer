import { describe } from 'vitest';
import { formatCard, RANK } from '../../cards/cards.ts';
import { pack } from '../../cards/deck.ts';
import type { Layout } from '../../cards/layout.ts';
import { mulberry32, shuffle } from '../../cards/rng.ts';
import type { Game } from '../../game.ts';
import { acesUp } from './rules.ts';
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
  const s = midGame(acesUp({ proofs: true }), seed, 3 + (seed % 40));
  const columns = Array.from({ length: 4 }, (_, c) => Array.from({ length: s.cols.len[c]! }, (_, i) => s.cols.at(c, i)));
  const stock = Array.from(s.stock.subarray(0, s.stockLen));
  return { tableau: text(columns), stock: text([stock]), discard: text([others([...columns, stock])]) };
}

/** Any cards anywhere: columns of any depth, and a stock that may not deal evenly. */
function oddDeal(seed: number): Layout {
  const rng = mulberry32(seed);
  const cards = shuffle(pack(), seed);
  const gone = cards.filter((c) => RANK[c] !== 1 && rng() < 0.4);
  const rest = cards.filter((c) => !gone.includes(c));
  const columns = Array.from({ length: 4 }, () => rest.splice(0, Math.floor(rng() ** 2 * 10)));
  return { tableau: text(columns), stock: text([rest]), discard: text([gone]) };
}

describe('aces-up bits', () => {
  for (const proofs of [false, true]) {
    const game = acesUp({ proofs });
    checkBits(game, { walks: 300, solves: 200 });
    describe('from mid-game', () => checkBits(game, { deal: midDeal, walks: 300, solves: 300, maxStates: 2_000 }));
    describe('from odd layouts', () => checkBits(game, { deal: oddDeal, walks: 300, solves: 300, maxStates: 2_000 }));
  }
});
