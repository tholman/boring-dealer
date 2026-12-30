import { describe, expect, it } from 'vitest';
import { monteCarlo as dealer } from '../../index.ts';
import { monteCarlo, TOUCHING } from './rules.ts';
import { formatCard } from '../../cards/cards.ts';
import { pack } from '../../cards/deck.ts';
import { Solver } from '../../search/solve.ts';
import { checkGame } from '../../../test/check-game.ts';

describe('monte carlo', () => {
  const game = monteCarlo();
  checkGame(game, [1, 2, 3, 4].map((seed) => game.deal(seed)));

  it('has 72 pairs of places that touch', () => expect(TOUCHING).toHaveLength(72));

  it('solves most deals within a small budget', () => {
    const solver = new Solver(game);
    let solved = 0;
    for (let seed = 1; seed <= 40; seed++) if (solver.solve(game.deal(seed), { maxStates: 5_000 }).outcome === 'solved') solved++;
    expect(solved).toBeGreaterThanOrEqual(32);
  });

  /** These cards along the rows, and every other one taken. */
  const grid = (...cards: string[]) => ({
    tableau: Array.from({ length: 25 }, (_, i) => (cards[i] ? [cards[i]!] : [])),
    discard: [pack().map((c) => formatCard(c)).filter((c) => !cards.includes(c))],
  });
  it('closes up along the rows, so the end of one meets the start of the next', () => {
    // The Kings touch only once the Queens are gone and the cards have closed up.
    const { outcome, steps } = new Solver(game).solve(grid('KS', 'QS', 'QH', 'KH'));
    expect(outcome).toBe('solved');
    expect(steps!.map((s) => s.type)).toEqual(['remove', 'deal', 'remove']);
  });

  it('says lost when two pairs keep each other apart', () => {
    expect(new Solver(game).solve(grid('KS', '2S', 'KH', '2H')).outcome).toBe('unsolvable');
  });

  it('tells its moves card by card, through every closing up', () => {
    const { solution, table } = dealer().deal('hello');
    const gone = solution.filter((m) => m.type === 'remove').flatMap((m) => m.cards);
    expect(new Set(gone).size).toBe(52);
    for (const m of solution) if (m.type === 'remove') expect(m.cards[0]!.slice(0, -1)).toBe(m.cards[1]!.slice(0, -1));
    expect(table.tableau).toHaveLength(25);
  });

  it('one place holds one card', () => {
    const two = grid('KS', 'QS');
    two.tableau[0] = ['KS', 'QS'];
    two.tableau[1] = [];
    expect(() => game.load(two)).toThrow(/one card/);
  });
});
