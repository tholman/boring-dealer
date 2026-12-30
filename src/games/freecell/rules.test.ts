import { describe, expect, it } from 'vitest';
import { freecell } from './rules.ts';
import { Solver } from '../../search/solve.ts';
import { checkGame } from '../../../test/check-game.ts';

const deal = (seed: number) => freecell().deal(seed);

describe('freecell', () => {
  checkGame(freecell(), [1, 2, 3].map(deal));

  it('solves nearly every deal within a small budget', () => {
    const solver = new Solver(freecell());
    let solved = 0;
    for (let seed = 1; seed <= 20; seed++) if (solver.solve(deal(seed), { maxStates: 20_000 }).outcome === 'solved') solved++;
    expect(solved).toBeGreaterThanOrEqual(19);
  });

  it('a won position is solved with no steps', () => {
    const suit = (s: string) => ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].map((r) => r + s);
    const res = new Solver(freecell()).solve({ foundation: ['S', 'H', 'D', 'C'].map(suit) });
    expect(res).toEqual({ outcome: 'solved', states: 0, steps: [] });
  });

  it('rejects a layout that is not one pack', () => {
    expect(() => freecell().load({ tableau: [['AS', 'AS'], [], [], [], [], [], [], []] })).toThrow(/expected 1/);
  });
});
