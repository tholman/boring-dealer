import { describe, expect, it } from 'vitest';
import { freecell, golf, spider } from '../games/index.ts';
import type { Game } from '../game.ts';
import { BitSearch } from './bit-search.ts';
import { Back, Mood, Shake, usualHow, type How } from './how.ts';
import { Solver } from './solve.ts';

const games: Game<any, any>[] = [freecell(), golf(), spider({ suits: 2 }), spider({ suits: 4 })];
const at = (game: Game<any, any>, seed: number, strategy: How, maxStates: number) => new Solver(game).solve(game.deal(seed), { strategy, maxStates });

describe('ways to search', () => {
  it('auto is what the game says', () => {
    expect(usualHow({})).toBe('depth-first');
    expect(usualHow({ score: () => 0 })).toBe('best-first');
    expect(usualHow({ score: () => 0, weights: { score: 1, depth: 0, beam: 8 } })).toBe('beam');
    expect(usualHow({ weights: { score: 1, depth: 0, beam: 8 } })).toBe('depth-first');
  });

  it.each(games)('$id: a beam gives the same answers packed and plain, and its wins are wins', (game) => {
    const outcomes = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const packed = at({ ...game, search: undefined }, seed, 'beam', 6_000);
      expect(at({ ...game, bits: undefined }, seed, 'beam', 6_000), `seed ${seed}`).toEqual(packed);
      outcomes.add(packed.outcome);
    }
    expect(outcomes.size).toBeGreaterThan(0);
  });

  it('a beam that never leaves anything out has seen it all', () => {
    // Golf is small enough to finish: a beam and best-first agree on what is lost.
    const game = golf();
    let lost = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const beam = at({ ...game, weights: { score: 1, depth: 0, beam: 4_000 } }, seed, 'beam', 400_000);
      const best = at(game, seed, 'best-first', 400_000);
      if (beam.outcome !== 'gave-up' && best.outcome !== 'gave-up') expect(beam.outcome, `seed ${seed}`).toBe(best.outcome);
      if (beam.outcome === 'unsolvable') lost++;
    }
    expect(lost).toBeGreaterThan(5);
  });

  it('goes back along the best line so far, and never to a lost place', () => {
    const never = new Back<number>();
    never.done(1, () => [2, 1, 0]);
    expect(never.next(() => false)).toEqual([]);

    const always = new Back<number>(100);
    expect(always.next(() => false)).toEqual([]); // no line yet
    always.done(5, () => [3, 2, 1, 0]);
    always.done(6, () => [9, 8, 0]); // a worse try
    const starts = new Set(Array.from({ length: 100 }, () => always.next((place) => place === 3).join()));
    expect([...starts].sort()).toEqual(['', '1', '1,2']);
  });

  it('is in a new mood every try but the first, the same ones every time', () => {
    const moods = () => {
      const mood = new Mood(3);
      expect(mood.on).toBe(false);
      return Array.from({ length: 100 }, () => (mood.next(), [...mood.likes]));
    };
    expect([...new Set(moods().flat())].sort((a, b) => a - b)).toEqual([-3, -2, -1, 0, 1, 2, 3]);
    expect(new Set(moods().map(String)).size).toBeGreaterThan(95);
    expect(moods()).toEqual(moods());
    const calm = new Mood();
    calm.next();
    expect(calm.on).toBe(false);
  });

  it('shakes the scores from the second try on, the same way every time', () => {
    const shaken = () => {
      const shake = new Shake(10);
      expect(shake.next()).toBe(0);
      shake.start();
      return Array.from({ length: 200 }, () => shake.next());
    };
    expect([...new Set(shaken())].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(shaken()).toEqual(shaken());
    const still = new Shake();
    still.start();
    expect(still.next()).toBe(0);
  });

  it.each(games)('$id: starting over gives the same answers packed and plain', (game) => {
    const weights = { ...(game.weights ?? { score: 1, depth: 0 }), patience: 300, tries: 4, shake: 20 };
    for (let seed = 1; seed <= 12; seed++) {
      const packed = at({ ...game, weights, search: undefined }, seed, 'best-first', 4_000);
      expect(at({ ...game, weights, bits: undefined }, seed, 'best-first', 4_000), `seed ${seed}`).toEqual(packed);
    }
  });

  it('needs a score to know what is best', () => {
    const { score: _, ...unscored } = golf();
    for (const how of ['best-first', 'beam'] as const) expect(() => at(unscored, 1, how, 100)).toThrow(/no score/);
    expect(new BitSearch(golf().bits!, 100).run(golf().load(golf().deal(1)), 5, 'beam')).toBe('gave-up');
  });
});
