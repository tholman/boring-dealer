import { describe, expect, it } from 'vitest';
import { GAMES } from '../test/games.ts';
import { freecell } from './games/freecell/rules.ts';
import { klondike } from './games/klondike/rules.ts';
import { Grader, grade } from './grade.ts';
import { pick } from './pick.ts';
import { solve } from './search/solve.ts';

describe('grade', () => {
  // Seeds the cut-offs were not set on.
  it.each(Object.entries(GAMES))('%s: easy, medium and hard deals all turn up, and grade the same again', (_, make) => {
    const game = make();
    const grader = new Grader(game);
    const seen = new Map<string, { seed: number; score: number }>();
    for (let seed = 700_001; seen.size < 3 && seed < 700_401; seed++) {
      const r = grader.grade(game.deal(seed));
      if (r.outcome === 'solved' && !seen.has(r.difficulty)) seen.set(r.difficulty, { seed, score: r.score });
    }
    expect([...seen.keys()].sort()).toEqual(['easy', 'hard', 'medium']);
    expect(seen.get('easy')!.score).toBeLessThan(seen.get('medium')!.score);
    expect(seen.get('medium')!.score).toBeLessThan(seen.get('hard')!.score);
    for (const [difficulty, { seed, score }] of seen) expect(grade(make(), game.deal(seed))).toMatchObject({ difficulty, score });
  });

  it('keeps the solve, and does not depend on the budget that found it', () => {
    const game = freecell();
    const deal = game.deal(3);
    const r = grade(game, deal);
    expect(r).toMatchObject({ ...solve(game, deal) });
    const more = grade(game, deal, { maxStates: 100_000 });
    expect(r.outcome === 'solved' && more.outcome === 'solved' && more.score === r.score).toBe(true);
  });

  it('says so when a deal is not won', () => {
    expect(grade(freecell(), freecell().deal(1), { maxStates: 2 })).toEqual({ outcome: 'gave-up', states: 2 });
  });

  it('picks by difficulty: the first winnable candidate that grades so', () => {
    const game = klondike({ draw: 3 });
    const hard = pick(game, 9, { difficulty: 'hard' })!;
    expect(hard.result).toMatchObject({ outcome: 'solved', difficulty: 'hard' });
    expect(grade(game, hard.layout)).toEqual(hard.result);
    for (let from = 0; from < hard.k; ) {
      const p = pick(game, 9, { from })!;
      if (p.k < hard.k) expect(grade(game, p.layout)).not.toMatchObject({ difficulty: 'hard' });
      from = p.k + 1;
    }
  });
});
