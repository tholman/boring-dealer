import { describe, expect, it } from 'vitest';
import { canfield } from './rules.ts';
import { BitSearch } from '../../search/bit-search.ts';
import { Solver } from '../../search/solve.ts';
import { checkGame } from '../../../test/check-game.ts';

describe('canfield', () => {
  const game = canfield();
  checkGame(game, [1, 2, 3, 4].map((seed) => game.deal(seed)));

  it('deals 13 to the reserve, one home, one to each column and the rest to the stock', () => {
    const { tableau, reserve, stock, foundation } = game.deal(1);
    expect([tableau!.map((t) => t.length), reserve![0]!.length, stock![0]!.length, foundation!.flat().length]).toEqual([[1, 1, 1, 1], 13, 34, 1]);
  });

  it('solves most deals within a small budget', () => {
    const solver = new Solver(game);
    let solved = 0;
    for (let seed = 1; seed <= 40; seed++) if (solver.solve(game.deal(seed), { maxStates: 10_000 }).outcome === 'solved') solved++;
    expect(solved).toBeGreaterThanOrEqual(26);
  });

  it('never calls a game lost that it goes on to win', () => {
    const search = new BitSearch({ ...game.bits!, dead: undefined, deadLate: false }, game.maxMoves, { weights: game.weights });
    let asked = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const s = game.load(game.deal(seed));
      if (search.run(s, 5_000, 'beam') !== 'solved') continue;
      for (const m of search.path.subarray(0, search.length)) {
        expect(game.dead!(s), `seed ${seed}\n${game.dump(s)}`).toBe(false);
        game.play(s, m);
        asked++;
      }
    }
    expect(asked).toBeGreaterThan(3_000);
  });

  // Deals where a column got so long that it held the very card it could move onto. All of them can be won, and at some
  // point on the way to it a search through everything said they couldn't.
  it('never proves a game lost that it goes on to win, however long the columns', () => {
    const search = new BitSearch(game.bits!, game.maxMoves, { weights: { ...game.weights!, glooms: [] } });
    let asked = 0;
    for (const seed of [950031156, 960001176, 960009147, 960014638, 960027297, 960033072, ...Array.from({ length: 40 }, (_, i) => 700 + i)]) {
      const s = game.load(game.deal(seed));
      if (search.run(s, 20_000, 'beam') !== 'solved') continue;
      for (const m of search.path.slice(0, search.length)) {
        if (game.forced!(s) < 0) {
          expect(search.run(s, 1_500, 'depth-first'), `seed ${seed}\n${game.dump(s)}`).not.toBe('exhausted');
          asked++;
        }
        game.play(s, m);
      }
    }
    expect(asked).toBeGreaterThan(1_500);
  });

  it('is unsure once a column holds a card it could move onto', () => {
    const blurs = (count: number) => {
      const s = game.load(game.deal(1));
      s.cols.load([{ cards: Array.from({ length: count }, (_, i) => i), down: 0 }, ...Array.from({ length: 3 }, () => ({ cards: [], down: 0 }))] as never, false);
      return game.blurs!(s);
    };
    expect([blurs(25), blurs(26)]).toEqual([false, true]);
  });

  it('goes round: a King lies on an Ace, and follows the Queen home before the Ace', () => {
    const names = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
    const from = (suit: string, count: number) => names.map((_, i) => names[(i + 11) % 13]! + suit).slice(0, count); // Q K A 2 ... J
    const layout = { tableau: [['AS', 'KH'], [], [], []], foundation: [from('S', 2), from('H', 1), from('D', 13), from('C', 13)], stock: [[...from('H', 13).slice(2), ...from('S', 13).slice(3)].reverse()] };
    expect(new Solver(game).solve(layout).outcome).toBe('solved');
    expect(() => game.load({ ...layout, tableau: [['KH', 'AS'], [], [], []] })).toThrow(/must be a run/);
  });

  it('needs to know where the foundations start', () => {
    expect(() => game.load({ tableau: [['AS'], [], [], []] })).toThrow();
  });
});
