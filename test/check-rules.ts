// Is a game right? Every line the dealer finds, step by step through the referee's
// own rules (referee.ts); and on late positions, the dealer's verdict against
// trying everything.
//
//   describe('golf, by the referee', () => checkRules('golf', golf()));

import { expect, it } from 'vitest';
import type { Game } from '../src/game.ts';
import { hint } from '../src/hint.ts';
import { Solver } from '../src/search/solve.ts';
import { late } from './late.ts';
import { read, Referee, write, type Position } from './referee.ts';

/**
 * `name`: the referee's rules to use, as in test/games.ts. `positions`: small ones to judge,
 * instead of `count` from late(). `lost`: how many must turn out lost, so both verdicts are really tried.
 * `wins`: seeds it's known to win, to find lines quicker.
 */
export function checkRules(name: string, game: Game, { positions, lost = 10, count: tries = 150, wins = [] }: { positions?: () => Position[]; lost?: number; count?: number; wins?: readonly number[] } = {}): void {
  const referee = new Referee(name);

  if (!positions) checkLines(referee, game, wins);

  // Only for games that claim proofs: the others never say 'unsolvable', and their wins are checked above.
  if (game.complete !== false) it(`${game.id}: its verdict on late positions is the truth`, () => {
    const solver = new Solver(game);
    const count = { won: 0, lost: 0 };
    (positions?.() ?? late(referee, game, tries)).forEach((p, i) => {
      const truth = referee.winnable(p, 2_000);
      if (truth === undefined) return; // too big to try everything
      count[truth ? 'won' : 'lost']++;
      // As it lies, and with any finished run taken home, are the same position.
      const settled = referee.settle(p);
      for (const layout of settled === p ? [write(p)] : [write(p), write(settled)]) {
        expect(solver.solve(layout, { maxStates: 100_000 }).outcome, `position ${i}: ${JSON.stringify(layout)}`).toBe(truth ? 'solved' : 'unsolvable');
      }
    });
    expect(count.won, 'positions still winnable').toBeGreaterThanOrEqual(10);
    if (lost > 0) expect(count.lost, 'positions already lost').toBeGreaterThanOrEqual(lost);
  });
}

function checkLines(referee: Referee, game: Game, wins: readonly number[]): void {
  it(`${game.id}: every line it finds is legal and wins`, () => {
    const solver = new Solver(game);
    let won = 0;
    for (let k = 0; won < 30; k++) {
      const seed = wins[k] ?? 20_001 + k;
      const deal = game.deal(seed);
      const { steps } = solver.solve(deal);
      if (!steps) continue;
      won++;
      let p = read(deal);
      for (const step of steps) p = referee.play(p, step);
      expect(referee.won(p), `seed ${seed}`).toBe(true);
    }
  });

  it(`${game.id}: a hint is a legal step`, () => {
    const deal = game.deal(20_001);
    for (const { step } of hint(game, deal, { samples: 4 })) expect(() => referee.play(read(deal), step)).not.toThrow();
  });
}
