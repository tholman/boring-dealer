import { describe, expect, it } from 'vitest';
import { freecell, type FreeCellLayout } from './games/freecell/rules.ts';
import { lastWinnable } from './last-winnable.ts';
import { solve, Solver, type SolveResult } from './search/solve.ts';

describe('lastWinnable', () => {
  const game = freecell({ cells: 1 });
  // The four Kings bury what is needed, worse and worse.
  const home = (n: number) => [0, 1, 2, 3].map((s) => Array.from({ length: n }, (_, i) => s * 13 + i));
  const good: FreeCellLayout = { tableau: [['KS', 'QS'], ['KH', 'QH'], ['KD', 'QD'], ['KC', 'QC'], [], [], [], []], foundation: home(11) };
  const lost = freecell({ cells: 0, columns: 1 });
  const stuck: FreeCellLayout = { tableau: [['QS', 'KS', 'QH', 'KH', 'QD', 'KD', 'QC', 'KC']], foundation: home(11) };
  const fine: FreeCellLayout = { tableau: [['KC', 'QC', 'KD', 'QD', 'KH', 'QH', 'KS', 'QS']], foundation: home(11) };

  it('is the last position while nothing is lost', () => {
    expect(lastWinnable(game, [good, good])).toMatchObject({ index: 1, proven: true });
  });

  it('walks back past lost positions, and knows they are proven lost', () => {
    expect(solve(lost, stuck).outcome).toBe('unsolvable');
    const last = lastWinnable(lost, [fine, fine, stuck, stuck])!;
    expect(last).toMatchObject({ index: 1, proven: true });
    expect(last.result.steps).toHaveLength(8);
  });

  it('says when a later position was only given up on', () => {
    const cells4 = freecell();
    expect(lastWinnable(cells4, [good, cells4.deal(1)], { maxStates: 2 })).toMatchObject({ index: 0, proven: false });
  });

  it('finds the same one as looking at them all, wherever it is, in far fewer solves', () => {
    const solver = new Solver(lost);
    let solves = 0;
    const own = solver.solve.bind(solver);
    solver.solve = (...args) => (solves++, own(...args));
    for (let index = 0; index < 60; index++) {
      const tables = Array.from({ length: 60 }, (_, i) => (i <= index ? fine : stuck));
      solves = 0;
      expect(lastWinnable(lost, tables, {}, solver)).toMatchObject({ index, proven: true });
      expect(solves).toBeLessThanOrEqual(12);
    }
  });

  it('steps over none that it could not tell', () => {
    const table = { solved: fine, unsolvable: stuck, 'gave-up': fine };
    for (let mix = 0; mix < 3 ** 7; mix++) {
      // Won or unsure up to some point, then unsure or lost.
      const said = Array.from({ length: 7 }, (_, i) => (['solved', 'gave-up', 'unsolvable'] as const)[Math.floor(mix / 3 ** i) % 3]!);
      if (said.indexOf('unsolvable') >= 0 && said.lastIndexOf('solved') > said.indexOf('unsolvable')) continue;
      const tables = said.map((s) => ({ ...table[s] }));
      const solver = new Solver(lost);
      solver.solve = (t) => ({ outcome: said[tables.indexOf(t as FreeCellLayout)]!, states: 1, steps: [] }) as SolveResult;
      const index = said.lastIndexOf('solved');
      if (index < 0) expect(lastWinnable(lost, tables, {}, solver)).toBeUndefined();
      else expect(lastWinnable(lost, tables, {}, solver)).toMatchObject({ index, proven: index === 6 || said[index + 1] === 'unsolvable' });
    }
  });

  it('is undefined when none is winnable', () => {
    expect(lastWinnable(lost, [stuck])).toBeUndefined();
    expect(lastWinnable(lost, [])).toBeUndefined();
  });
});
