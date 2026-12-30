import { describe, expect, it } from 'vitest';
import { checkGame } from '../../../test/check-game.ts';
import { Solver } from '../../search/solve.ts';
import { eightOff } from './rules.ts';

const suit = (s: string, from = 1, to = 13) => ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].slice(from - 1, to).map((r) => r + s);

describe('eight off', () => {
  const game = eightOff();
  checkGame(game);

  it('deals eight columns of six, all face up, and the last four cards into cells', () => {
    const deal = game.deal(7);
    expect(deal.tableau.map((c) => c.length)).toEqual([6, 6, 6, 6, 6, 6, 6, 6]);
    expect(deal.cell.map((c) => c.length)).toEqual([1, 1, 1, 1, 0, 0, 0, 0]);
    expect([...deal.tableau, ...deal.cell].flat().some((c) => c.startsWith('~'))).toBe(false);
  });

  it('wins nearly every deal within a small budget', () => {
    const solver = new Solver(game);
    let won = 0;
    for (let seed = 1; seed <= 200; seed++) if (solver.solve(game.deal(seed), { maxStates: 20_000 }).outcome === 'solved') won++;
    expect(won).toBeGreaterThanOrEqual(198);
  });

  it('only a King goes to an empty column', () => {
    // The spades are left, with every cell full: all hangs on the card over the Ace.
    const over = (blocker: string, cells: string[], column: string[]) => {
      const tableau = [['AS', blocker], column, ...Array.from({ length: 6 }, () => [])];
      return new Solver(game).solve({ tableau, cell: cells.map((c) => [c]), foundation: [[], suit('H'), suit('D'), suit('C')] }).outcome;
    };
    expect(over('KS', suit('S', 2, 9), ['10S', 'QS', 'JS'])).toBe('solved');
    expect(over('2S', suit('S', 3, 10), ['JS', 'KS', 'QS'])).toBe('unsolvable');
  });

  it('rejects a layout that is not one pack, and two cards in a cell', () => {
    const none = Array.from({ length: 7 }, () => []);
    expect(() => game.load({ tableau: [['AS', 'AS'], ...none] })).toThrow(/expected 1/);
    expect(() => game.load({ cell: [suit('S'), ...none], foundation: [[], suit('H'), suit('D'), suit('C')] })).toThrow(/holds one card/);
  });
});
