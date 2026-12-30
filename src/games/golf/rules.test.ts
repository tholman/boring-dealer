import { describe, expect, it } from 'vitest';
import { formatCard } from '../../cards/cards.ts';
import type { Layout } from '../../cards/layout.ts';
import { pack } from '../../cards/deck.ts';
import { golf } from './rules.ts';
import { Solver } from '../../search/solve.ts';
import { checkGame } from '../../../test/check-game.ts';

const deal = (seed: number) => golf().deal(seed);

describe('golf', () => {
  checkGame(golf(), [1, 2, 3, 4].map(deal));

  it('solves the winnable deals within a small budget and proves others dead', () => {
    const solver = new Solver(golf());
    let solved = 0;
    let dead = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const r = solver.solve(deal(seed), { maxStates: 100_000 });
      if (r.outcome === 'solved') solved++;
      if (r.outcome === 'unsolvable') dead++;
    }
    expect(solved).toBeGreaterThanOrEqual(14);
    expect(dead).toBeGreaterThanOrEqual(8);
  });

  it('a Queen goes on a King, but there is no wrap from King to Ace', () => {
    const game = golf();
    const around = (tableau: string): Layout => {
      const rest = pack().map((c) => formatCard(c)).filter((c) => c !== tableau && c !== 'KH');
      return { tableau: [[tableau], [], [], [], [], [], []], stock: [rest], foundation: [['KH']] };
    };
    const out = new Int32Array(game.maxMoves);
    expect(game.moves(game.load(around('QS')), out, 0)).toBe(2); // the Queen, and a draw
    expect(game.moves(game.load(around('AS')), out, 0)).toBe(1); // only a draw
  });

  it('rejects a layout that is not one pack', () => {
    expect(() => golf().load({ tableau: [['AS', 'AS'], [], [], [], [], [], []] })).toThrow(/expected 1/);
  });
});
