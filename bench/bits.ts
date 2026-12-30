// A game against its packed twin (src/bits): the same deals, taking turns, so
// a busy machine slows both. Run: node bench/run.ts --bits [case|all] [deals]
import { Solver } from '../src/search/solve.ts';
import type { Case } from './bench.ts';

declare const performance: { now(): number };
declare const console: { log(...args: unknown[]): void };

export function compareBits(name: string, c: Case, deals: number): void {
  const game = c.game();
  if (!game.bits) return console.log(`${name.padEnd(24)} no packed twin`);
  const layouts = Array.from({ length: deals }, (_, i) => game.deal(i + 1));
  const sides = [new Solver({ ...game, bits: undefined }), new Solver(game)];
  const best = [Infinity, Infinity];
  const states = [0, 0];
  for (let round = 0; round < 4; round++) {
    sides.forEach((solver, side) => {
      let n = 0;
      const t0 = performance.now();
      for (const l of layouts) n += solver.solve(l, { maxStates: c.maxStates, strategy: c.strategy }).states;
      best[side] = Math.min(best[side]!, performance.now() - t0);
      states[side] = n;
    });
  }
  const [a, b] = best as [number, number];
  console.log(
    `${name.padEnd(24)} plain ${(a / deals).toFixed(3).padStart(8)} ms  bits ${(b / deals).toFixed(3).padStart(8)} ms  x${(a / b).toFixed(2)}` +
      `  ${String((states[1]! / b) | 0).padStart(6)} states/ms${states[0] === states[1] ? '' : '  STATES DIFFER'}`,
  );
}
