import { describe, expect, it } from 'vitest';
import { freecell, type FreeCellLayout } from './games/freecell/rules.ts';
import { lastWinnable } from './last-winnable.ts';
import { solve } from './search/solve.ts';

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

  it('is undefined when none is winnable', () => {
    expect(lastWinnable(lost, [stuck])).toBeUndefined();
    expect(lastWinnable(lost, [])).toBeUndefined();
  });
});
