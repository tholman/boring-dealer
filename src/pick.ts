// Picking a deal the solver wins. Candidate seeds run in a fixed order from a
// base seed; each is dealt (game.deal) and solved within a budget, and the
// first that solves, and passes `accept` when given, is the pick. Every
// runtime walks the same candidates to the same answers, so everyone picking
// from one base (today's date, say) lands on the same deal.

import type { Deal } from './cards/layout.ts';
import { seedOf, whole, type Seed } from './check.ts';
import type { Game } from './game.ts';
import { Grader, type Difficulty, type Graded } from './grade.ts';
import { Solver, type Solved, type SolveOptions } from './search/solve.ts';

/** Candidates tried before pick() gives up: enough for Pyramid, which wins about 1 deal in 25. */
export const DEFAULT_TRIES = 1000;

/** Candidate `k` from `base`: the base itself, then steps of 2^32 over the golden ratio, which spread evenly. */
export function candidateSeed(base: Seed, k: number): number {
  return (seedOf(base) + Math.imul(k, 0x9e3779b9)) >>> 0;
}

export interface PickOptions<G extends string = string> extends SolveOptions {
  /** Only a deal this hard (grade.ts). Slower: each winnable candidate is graded too. */
  difficulty?: Difficulty;
  /** First candidate to try. Default 0, the base itself. */
  from?: number;
  /** Candidates to try before giving up. */
  tries?: number;
  /** A further test of your own that a winnable candidate must pass: another rule set's solve, say. */
  accept?(candidate: Picked<G>): boolean;
}

export interface Picked<G extends string = string> {
  /** The deal's own seed: game.deal(seed) is `layout`. */
  seed: number;
  /** Its place in the candidate order. */
  k: number;
  layout: Deal<G>;
  /** The solve that won it, steps and all; graded too when you asked for a difficulty. */
  result: Solved | Graded;
}

/** What a caller holds on to between picks. With a grader of its own, it gets no score. */
interface Kept<S, G extends string> {
  solver?: Solver<S, G>;
  grader?: Grader<S, G> | undefined;
}

/**
 * The first candidate from `base` that the solver wins, and that has the
 * `difficulty` and passes the `accept` you ask for, or undefined after `tries`.
 * A pure function of its inputs: change the budget or an option and picks change.
 */
export function pick<S, G extends string>(game: Game<S, G>, base: Seed, options: PickOptions<NoInfer<G>> = {}, kept: Kept<S, G> = {}): Picked<G> | undefined {
  const { difficulty, from = 0, tries = DEFAULT_TRIES, accept, ...solving } = options;
  const first = seedOf(base);
  whole('from', from);
  whole('tries', tries, 1);
  const solver = kept.solver ?? new Solver(game);
  const grader = difficulty && (kept.grader ?? new Grader(game));
  for (let k = from; k < from + tries; k++) {
    const seed = candidateSeed(first, k);
    const layout = game.deal(seed);
    const solved = solver.solve(layout, solving);
    if (solved.outcome !== 'solved') continue;
    if (grader && grader.level(layout) !== difficulty) continue;
    const result = grader && !kept.grader ? grader.rate(layout, solved) : solved;
    const picked: Picked<G> = { seed, k, layout, result };
    if (!accept || accept(picked)) return picked;
  }
  return undefined;
}
