import { expect, it } from 'vitest';
import { spider } from '../games/spider/rules.ts';
import { BitSearch } from './bit-search.ts';
import { Solver } from './solve.ts';
import { inWasm, startWasm } from './wasm.ts';

it('a binary that will not start leaves the search to TypeScript', () => {
  expect(startWasm('not a binary')).toBeNull();
  const game = spider({ suits: 2 });
  const without = { ...game, search: inWasm({ binary: 'not a binary', how: 'best-first', write: () => {} }, BitSearch) };
  expect(new Solver(without).solve(game.deal(3))).toEqual(new Solver(game).solve(game.deal(3)));
});
