import { describe, expect, it } from 'vitest';
import { acesUp } from './rules.ts';
import { Solver } from '../../search/solve.ts';
import { checkGame } from '../../../test/check-game.ts';

const deal = (seed: number) => acesUp().deal(seed);

const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const nonAces = ['S', 'H', 'D', 'C'].flatMap((s) => RANKS.map((r) => r + s));

describe('aces-up', () => {
  checkGame(acesUp(), [1, 2, 3, 4].map(deal));
  describe('with proofs', () => checkGame(acesUp({ proofs: true }), [1, 2, 3].map(deal)));

  it('wins about a deal in four, and never by sliding a lone card', () => {
    const solver = new Solver(acesUp());
    let solved = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const res = solver.solve(deal(seed), { maxStates: 10_000 });
      if (res.outcome !== 'solved') continue;
      solved++;
      const depth = [1, 1, 1, 1];
      for (const step of res.steps!) {
        if (step.type === 'deal') for (let c = 0; c < 4; c++) depth[c]!++;
        else if (step.type === 'remove') depth[step.piles[0]!.index]!--;
        else if (step.type === 'move') {
          expect(depth[step.from.index], `seed ${seed}`).toBeGreaterThan(1);
          depth[step.from.index]!--;
          depth[step.to.index]!++;
        }
      }
    }
    expect(solved).toBeGreaterThanOrEqual(80);
    expect(solved).toBeLessThanOrEqual(120);
  });

  it('only claims a proof when asked for proofs', () => {
    expect(new Solver(acesUp()).solve(deal(31), { maxStates: 3_000 }).outcome).toBe('gave-up');
    expect(new Solver(acesUp({ proofs: true })).solve(deal(31), { maxStates: 200_000 }).outcome).toBe('unsolvable');
  });

  it('a won position is solved with no steps', () => {
    const res = new Solver(acesUp()).solve({ tableau: [['AS'], ['AH'], ['AD'], ['AC']], stock: [[]], discard: [nonAces] });
    expect(res).toEqual({ outcome: 'solved', states: 0, steps: [] });
  });

  it('discards a card under a higher one of its suit', () => {
    const rest = nonAces.filter((c) => c !== '2S');
    const res = new Solver(acesUp()).solve({ tableau: [['2S'], ['AS'], ['AH'], ['AD', 'AC']], stock: [[]], discard: [rest] });
    expect(res.outcome).toBe('solved');
    expect(res.steps).toEqual([{ type: 'remove', piles: [{ group: 'tableau', index: 0 }] }]);
  });

  it('rejects a layout that is not one pack', () => {
    expect(() => acesUp().load({ tableau: [['AS'], ['AS'], [], []], stock: [[]], discard: [[]] })).toThrow(/expected 1/);
  });
});
