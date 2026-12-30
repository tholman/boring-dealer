import { describe, expect, it } from 'vitest';
import { Solver } from '../../search/solve.ts';
import { microsoft } from './microsoft.ts';
import { freecell } from './rules.ts';

describe('microsoft freecell deals', () => {
  const game = freecell();
  const deal = (n: number) => game.dealCards(microsoft(n));

  it('deal 1 is the one everybody knows', () => {
    expect(deal(1).tableau.map((c) => c.join(' '))).toEqual([
      'JD KD 2S 4C 3S 6D 6S',
      '2D KC KS 5C 10D 8S 9C',
      '9H 9S 9D 10S 4S 8D 2H',
      'JC 5S QD QH 10H QS 6H',
      '5D AD JS 4H 8H 6C',
      '7H QC AS AC 2C 3D',
      '7C KH AH 4D JH 8C',
      '5H 3H 3C 7S 7D 10C',
    ]);
  });

  // The only unsolvable deals of the first 32,000 (one) and the first million (all eight).
  it('proves the famous impossible deals impossible', () => {
    const solver = new Solver(game);
    for (const n of [11982, 146692, 186216, 455889, 495505, 512118, 517776, 781948]) {
      expect(solver.solve(deal(n), { maxStates: 100_000 }).outcome, `deal ${n}`).toBe('unsolvable');
    }
  });

  it('claims no proof when cards may come back from the foundations', () => {
    expect(new Solver(freecell({ returns: true })).solve(deal(781948), { maxStates: 100_000 }).outcome).toBe('gave-up');
  });

  it('takes only real deal numbers', () => {
    for (const n of [0, -1, 1.5, NaN, 2 ** 31]) expect(() => microsoft(n)).toThrow(/Microsoft deal number/);
  });
});
