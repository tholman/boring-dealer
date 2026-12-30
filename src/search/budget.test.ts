import { describe, expect, it } from 'vitest';
import { Solver } from './solve.ts';
import { BitSearch } from './bit-search.ts';
import { freecell, klondike, scorpion, spider } from '../games/index.ts';
import type { Game } from '../game.ts';

const GAMES: Record<string, () => Game> = {
  'best-first': () => freecell(),
  beam: () => klondike({ draw: 3 }),
  'a wide beam': () => spider({ suits: 4 }),
  'depth-first': () => scorpion(),
};
const KINDS: Record<string, (g: Game) => Game> = {
  WebAssembly: (g) => g,
  TypeScript: (g) => ({ ...g, search: BitSearch }) as Game,
  'a game with no packed twin': (g) => ({ ...g, bits: undefined, search: undefined }) as unknown as Game,
};

describe('a time limit', () => {
  for (const [how, make] of Object.entries(GAMES)) {
    for (const [kind, as] of Object.entries(KINDS)) {
      it(`${how}, ${kind}: never changes an answer, only when it gives up`, () => {
        const game = as(make());
        const solver = new Solver(game);
        for (let seed = 1; seed <= 6; seed++) {
          const table = game.deal(seed);
          const max = 2_000;
          const usual = solver.solve(table, { maxStates: max });
          // Time to spare: looking at the clock changes nothing.
          expect(solver.solve(table, { maxStates: max, ms: 1e9 })).toEqual(usual);
        }
      });
    }
  }

  it('gives up in time', () => {
    const game = klondike({ draw: 3 });
    const solver = new Solver(game);
    let unsure = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const t0 = Date.now();
      const { outcome } = solver.solve(game.deal(seed), { ms: 1 });
      expect(Date.now() - t0).toBeLessThan(500);
      if (outcome === 'gave-up') unsure++;
    }
    expect(unsure).toBeGreaterThan(0);
  });

  it('must be a whole number', () => {
    const game = klondike();
    for (const ms of [0, -1, 1.5, NaN, Infinity]) expect(() => new Solver(game).solve(game.deal(1), { ms })).toThrow('ms');
  });
});
