import { describe } from 'vitest';
import { SUITS, card, formatCard } from '../../cards/cards.ts';
import type { Layout } from '../../cards/layout.ts';
import { mulberry32 } from '../../cards/rng.ts';
import type { Game } from '../../game.ts';
import { yukon, type YukonGroup, type YukonState } from './rules.ts';
import { Solver } from '../../search/solve.ts';
import { checkBits, plain } from '../../../test/check-bits.ts';


/** The position itself as a layout, so it loads as if it had been dealt. */
function layoutOf(s: YukonState): Layout {
  const tableau = Array.from(s.cols.len, (len, c) => Array.from({ length: len }, (_, i) => formatCard(s.cols.at(c, i), i >= s.cols.down[c]!)));
  const foundation = SUITS.map((_, suit) => Array.from({ length: s.home.count[suit]! }, (_, i) => formatCard(card(i + 1, suit))));
  return { tableau, foundation };
}

/** Seeded moves from the deal, leaning to the front of the list; every other seed starts far down a winning line instead. */
function midGame(game: Game<YukonState, YukonGroup>, seed: number): Layout {
  const rng = mulberry32(seed + 77);
  const s = game.load(game.deal(seed));
  const out = new Int32Array(game.maxMoves);
  const won = seed % 2 ? new Solver(plain(game)).solve(game.deal(seed), { maxStates: 3_000 }) : undefined;
  const steps = won?.steps ?? [];
  const line = Math.floor(steps.length * (0.3 + 0.65 * rng()));
  for (let i = 0; i < line; i++) {
    const n = game.moves(s, out, 0);
    const m = Array.from(out.subarray(0, n)).find((x) => {
      const step: (typeof steps)[number][] = [];
      game.steps(s, x, step);
      return JSON.stringify(step[0]) === JSON.stringify(steps[i]);
    });
    if (m === undefined) break;
    game.play(s, m);
  }
  for (let i = 5 + Math.floor(rng() * 40); i > 0; i--) {
    const n = game.moves(s, out, 0);
    if (n === 0) break;
    game.play(s, out[Math.floor(rng() ** 2 * n)]!);
  }
  return layoutOf(s);
}

describe.each([false, true])('yukon bits, proofs: %s', (proofs) => {
  const game = yukon({ proofs });
  checkBits(game, { walks: 300, actions: 400, solves: 300 });
  describe('from the middle of games', () => checkBits(game, { deal: (seed) => midGame(game, seed), walks: 300, solves: 150 }));
});
