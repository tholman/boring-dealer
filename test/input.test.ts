// What every game does with what it is given: bad input fails loudly.
import { describe, expect, it } from 'vitest';
import { freecell, golf } from '../src/games/index.ts';
import { pick } from '../src/pick.ts';
import { solve } from '../src/search/solve.ts';
import { GAMES } from './games.ts';

describe.each(Object.entries(GAMES))('%s input', (_, make) => {
  const game = make();
  const deal = game.deal(5);
  const cards = Object.values(deal).flat(2);

  it('reads the groups it deals, and no others', () => {
    expect(Object.keys(deal).every((g) => game.groups.includes(g))).toBe(true);
    expect(() => game.load({ ...deal, tabelau: [[]] })).toThrow(/no group "tabelau"/);
  });

  it('deals a pack in the order given, and only its own pack', () => {
    const a = game.dealCards(cards);
    game.load(a);
    expect(Object.values(a).flat(2).map((c) => c.replace('~', '')).sort()).toEqual(cards.map((c) => c.replace('~', '')).sort());
    expect(game.dealCards(cards)).toEqual(a);
    expect(() => game.dealCards(cards.slice(1))).toThrow(/needs this game's/);
    const other = cards.find((c) => c.replace('~', '') !== cards[0]!.replace('~', ''))!;
    expect(() => game.dealCards([other, ...cards.slice(1)]), 'one card twice, another missing').toThrow(/needs this game's/);
  });

  it('takes only whole 32-bit seeds', () => {
    for (const seed of [NaN, -1, 0.5, 2 ** 32]) expect(() => game.deal(seed)).toThrow(/a seed must be/);
  });
});

describe('budgets and options', () => {
  it('throws on a budget that is no number of positions', () => {
    for (const maxStates of [NaN, 0, -5, 1.5, Infinity]) expect(() => solve(golf(), golf().deal(1), { maxStates })).toThrow(/maxStates must be/);
    expect(() => pick(golf(), 1, { tries: NaN })).toThrow(/tries must be/);
    expect(() => pick(golf(), 1, { from: -1 })).toThrow(/from must be/);
    expect(() => pick(golf(), 1.5)).toThrow(/a seed must be/);
  });

  it("uses the game's own budget when given none", () => {
    const small = { ...freecell(), maxStates: 3 };
    expect(solve(small, small.deal(1))).toEqual({ outcome: 'gave-up', states: 3 });
  });
});
