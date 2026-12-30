import { describe, expect, it } from 'vitest';
import { formatCard } from '../../cards/cards.ts';
import { pack } from '../../cards/deck.ts';
import { shuffle } from '../../cards/rng.ts';
import { tripeaks } from './rules.ts';
import { Solver } from '../../search/solve.ts';
import { checkGame } from '../../../test/check-game.ts';

const deal = (seed: number) => tripeaks().deal(seed);

describe('tripeaks', () => {
  checkGame(tripeaks(), [1, 2, 3, 4].map(deal));

  it('solves nearly every deal within a small budget', () => {
    const solver = new Solver(tripeaks());
    let solved = 0;
    for (let seed = 1; seed <= 40; seed++) if (solver.solve(deal(seed), { maxStates: 30_000 }).outcome === 'solved') solved++;
    expect(solved).toBeGreaterThanOrEqual(38);
  });

  it('proves a hopeless deal unsolvable', () => {
    const res = new Solver(tripeaks()).solve(deal(56), { maxStates: 30_000 });
    expect(res.outcome).toBe('unsolvable');
  });

  it('a won position is solved with no steps', () => {
    const all = shuffle(pack(), 1).map((c) => formatCard(c));
    const res = new Solver(tripeaks()).solve({ stock: [all.slice(1)], foundation: [[all[0]!]] });
    expect(res).toEqual({ outcome: 'solved', states: 0, steps: [] });
  });

  it('rejects a layout that is not one pack', () => {
    expect(() => tripeaks().load({ tableau: Array.from({ length: 28 }, () => ['AS']) })).toThrow(/expected 1/);
  });
});
