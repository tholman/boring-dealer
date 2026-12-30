import { describe, expect, it } from 'vitest';
import { spider } from './rules.ts';
import { Solver } from '../../search/solve.ts';
import { checkGame } from '../../../test/check-game.ts';

const deal = (suits: 1 | 2 | 4, seed: number) => spider({ suits }).deal(seed);

describe.each([1, 2, 4] as const)('spider %i suit', (suits) => {
  const wins = suits === 4 ? { deals: 6, maxStates: 60_000 } : { deals: 40, maxStates: 8_000 };
  checkGame(spider({ suits }), [1, 2, 3].map((seed) => deal(suits, seed)), { wins });
  describe('with proofs', () => checkGame(spider({ suits, proofs: true }), [1, 2].map((seed) => deal(suits, seed)), { wins: { ...wins, by: spider({ suits }) } }));
});

describe('spider strength', () => {
  // Not seeds 1..40: the score was tuned on those.
  const want = { 1: [92, 40_000], 2: [72, 12_000] } as const; // of 100
  it.each([1, 2] as const)('%i suit solves most deals within its budget', (suits) => {
    const solver = new Solver(spider({ suits }));
    let solved = 0;
    for (let seed = 1001; seed <= 1100; seed++) {
      if (solver.solve(deal(suits, seed), { maxStates: want[suits][1] }).outcome === 'solved') solved++;
    }
    expect(solved).toBeGreaterThanOrEqual(want[suits][0]);
  });

  it('4 suits solves over half of its deals', () => {
    const solver = new Solver(spider({ suits: 4 }));
    let solved = 0;
    for (let seed = 1001; seed <= 1030; seed++) if (solver.solve(deal(4, seed), { maxStates: 200_000 }).outcome === 'solved') solved++;
    expect(solved).toBeGreaterThan(15);
  });

  it('a won position is solved with no steps', () => {
    const run = ['K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2', 'A'].map((r) => r + 'S');
    const res = new Solver(spider({ suits: 1 })).solve({ foundation: Array.from({ length: 8 }, () => run) });
    expect(res).toEqual({ outcome: 'solved', states: 0, steps: [] });
  });

  it('rejects a layout with the wrong cards', () => {
    expect(() => spider({ suits: 1 }).load({ tableau: Array.from({ length: 10 }, () => ['AS']), stock: [[]] })).toThrow(/expected 8/);
  });
});
