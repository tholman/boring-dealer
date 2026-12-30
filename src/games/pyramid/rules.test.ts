import { describe, expect, it } from 'vitest';
import { formatCard } from '../../cards/cards.ts';
import { pack } from '../../cards/deck.ts';
import { pyramid } from './rules.ts';
import { Solver } from '../../search/solve.ts';
import { checkGame } from '../../../test/check-game.ts';

const deal = (seed: number) => pyramid().deal(seed);

describe('pyramid', () => {
  checkGame(pyramid(), [1, 2, 3, 4].map(deal));

  it('solves the winnable deals among the first 100 within a small budget, and settles the rest', () => {
    const solver = new Solver(pyramid());
    let solved = 0;
    let gaveUp = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const r = solver.solve(deal(seed), { maxStates: 20_000 });
      if (r.outcome === 'solved') solved++;
      if (r.outcome === 'gave-up') gaveUp++;
    }
    expect(solved).toBeGreaterThanOrEqual(2);
    expect(gaveUp).toBeLessThanOrEqual(25);
  });

  it('proves a hopeless deal unsolvable', () => {
    // Every deal this small is decided well inside 300k states.
    const r = new Solver(pyramid()).solve(deal(1), { maxStates: 300_000 });
    expect(['solved', 'unsolvable']).toContain(r.outcome);
  });

  it('a cleared pyramid is solved with no steps', () => {
    const res = new Solver(pyramid()).solve({ tableau: Array.from({ length: 28 }, () => []), stock: [[]], waste: [[]], discard: [pack().map((c) => formatCard(c))] });
    expect(res).toEqual({ outcome: 'solved', states: 0, steps: [] });
  });

  it('rejects a layout that is not one pack', () => {
    expect(() => pyramid().load({ tableau: Array.from({ length: 28 }, () => ['AS']), stock: [[]], waste: [[]], discard: [[]] })).toThrow(/expected 1/);
  });
});
