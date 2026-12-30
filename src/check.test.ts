import { describe, expect, it } from 'vitest';
import { seedOf } from './check.ts';
import { golf } from './games/golf/rules.ts';
import { pick } from './pick.ts';

describe('seeds', () => {
  it('a number is itself; text always gives the same number', () => {
    expect([0, 42, 0xffffffff].map(seedOf)).toEqual([0, 42, 0xffffffff]);
    expect(['', 'hello', '2027-01-01', '♠'].map(seedOf)).toMatchInlineSnapshot(`
      [
        2872998923,
        2290972270,
        1773858151,
        821826306,
      ]
    `);
  });

  it('text that looks alike gives different deals, spread evenly', () => {
    const days = Array.from({ length: 20_000 }, (_, i) => seedOf(`day ${i}`));
    expect(new Set(days).size).toBeGreaterThan(19_995);
    const buckets = new Array<number>(16).fill(0);
    for (const d of days) buckets[d & 15]!++;
    expect(Math.min(...buckets)).toBeGreaterThan(1_100); // 1,250 each, give or take
    expect(Math.max(...buckets)).toBeLessThan(1_400);
  });

  it('text works wherever a seed does, and a pick can be dealt again by its number', () => {
    const game = golf();
    expect(game.deal('hello')).toEqual(game.deal(seedOf('hello')));
    const picked = pick(game, 'hello')!;
    expect(picked).toEqual(pick(game, 'hello'));
    expect(game.deal(picked.seed)).toEqual(picked.layout);
  });

  it('anything else throws', () => {
    for (const bad of [-1, 1.5, NaN, 2 ** 32, undefined, null, {}]) expect(() => seedOf(bad as never)).toThrow(/seed/);
  });
});
