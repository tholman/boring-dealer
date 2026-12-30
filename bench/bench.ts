// Speed and strength of one game: solved share, ms and states per deal.
// Run through run.ts, which finds the cases in ./cases.
import type { Game } from '../src/game.ts';
import { Solver, type SolveOptions } from '../src/search/solve.ts';

// The library is typed without DOM or Node; the bench needs only these.
declare const performance: { now(): number };
declare const console: { log(...args: unknown[]): void };

/** A game (dealt by its own deal(), as card.toys deals it) and its production budget. */
export interface Case {
  game: () => Game;
  maxStates: number;
  strategy?: SolveOptions['strategy'];
}

export function runCase(name: string, c: Case, deals: number, maxStates = c.maxStates): void {
  const game = c.game();
  const solver = new Solver(game);
  let solved = 0;
  let unsolvable = 0;
  let states = 0;
  let steps = 0;
  const t0 = performance.now();
  for (let seed = 1; seed <= deals; seed++) {
    const r = solver.solve(game.deal(seed), { maxStates, strategy: c.strategy });
    if (r.outcome === 'solved') {
      solved++;
      steps += r.steps.length;
    }
    if (r.outcome === 'unsolvable') unsolvable++;
    states += r.states;
  }
  const ms = performance.now() - t0;
  console.log(
    `${name.padEnd(16)} max ${String(maxStates).padStart(8)}  solved ${String(solved).padStart(3)}/${deals}` +
      `  dead ${String(unsolvable).padStart(3)}  ${(ms / deals).toFixed(1).padStart(7)} ms/deal` +
      `  ${String((states / deals) | 0).padStart(7)} states/deal  ${String((states / ms) | 0).padStart(5)} states/ms` +
      `  ${solved ? (steps / solved).toFixed(0) : '-'} steps`,
  );
}
