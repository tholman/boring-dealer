import { describe, expect, it } from 'vitest';
import { candidateSeed, pick } from './pick.ts';
import { freecell } from './games/freecell/rules.ts';
import { pyramid } from './games/pyramid/rules.ts';
import { Solver } from './search/solve.ts';

describe('pick', () => {
  it('walks candidates from the base itself, all distinct', () => {
    expect(candidateSeed(20270101, 0)).toBe(20270101);
    const seeds = new Set(Array.from({ length: 1000 }, (_, k) => candidateSeed(20270101, k)));
    expect(seeds.size).toBe(1000);
    for (const s of seeds) expect(s >>> 0).toBe(s);
  });

  it('picks the first candidate the solver wins, the same every time', () => {
    const game = pyramid(); // about 1 deal in 25 is winnable, so the walk is long
    const picked = pick(game, 7, { maxStates: 2_000 })!;
    expect(picked.result.outcome).toBe('solved');
    expect(picked.seed).toBe(candidateSeed(7, picked.k));
    expect(picked.layout).toEqual(game.deal(picked.seed));
    const solver = new Solver(game);
    for (let k = 0; k < picked.k; k++) {
      expect(solver.solve(game.deal(candidateSeed(7, k)), { maxStates: 2_000 }).outcome).not.toBe('solved');
    }
    expect(pick(pyramid(), 7, { maxStates: 2_000 })).toEqual(picked);
  });

  it('starts at `from`, honours `accept`, and gives up after `tries`', () => {
    const first = pick(freecell(), 1, { maxStates: 20_000 })!;
    const later = pick(freecell(), 1, { maxStates: 20_000, from: first.k + 1 })!;
    expect(later.k).toBeGreaterThan(first.k);
    expect(pick(freecell(), 1, { maxStates: 20_000, accept: (c) => c.k > first.k })).toEqual(later);
    expect(pick(freecell(), 1, { maxStates: 20_000, tries: 5, accept: () => false })).toBeUndefined();
  });
});
