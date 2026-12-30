// Every game's search in WebAssembly, and what happens without it.
import { describe, expect, it } from 'vitest';
import type { Game } from '../src/game.ts';
import { acesUp, freecell, klondike, spider, yukon } from '../src/games/index.ts';
import { BitSearch } from '../src/search/bit-search.ts';
import { Solver } from '../src/search/solve.ts';
import { inWasm, startWasm } from '../src/search/wasm.ts';
import { checkWasm } from './check-wasm.ts';
import { GAMES } from './games.ts';

const EVERY: Record<string, () => Game> = {
  ...GAMES,
  // Rules an option turns on, that no game of the list has.
  'aces-up-complete': () => acesUp({ proofs: true }),
  'yukon-complete': () => yukon({ proofs: true }),
  'spider-1-complete': () => spider({ suits: 1, proofs: true }),
  'spider-2-complete': () => spider({ suits: 2, proofs: true }),
  'spider-4-complete': () => spider({ suits: 4, proofs: true }),
  'klondike-draw1-reverse': () => klondike({ draw: 1, reverse: true }),
  'freecell-2-cells': () => freecell({ cells: 2 }),
  'freecell-6-columns': () => freecell({ columns: 6 }),
};

describe.each(Object.entries(EVERY))('%s', (_, make) => checkWasm(make()));

it('a binary that will not start leaves the search to TypeScript', () => {
  expect(startWasm('not a binary')).toBeNull();
  const game = spider({ suits: 2 });
  const without = { ...game, search: inWasm({ binary: 'not a binary', how: 'best-first', write: () => {} }, BitSearch) };
  expect(new Solver(without).solve(game.deal(3))).toEqual(new Solver(game).solve(game.deal(3)));
});
