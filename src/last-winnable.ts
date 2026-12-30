// Where did it go wrong? Given the positions of a game so far (an undo
// history), the last one that could still be won.

import type { Layout } from './cards/layout.ts';
import type { Game } from './game.ts';
import { Solver, type Solved, type SolveOptions } from './search/solve.ts';

export interface LastWinnable {
  /** Its place in the positions given. The last of them: nothing is lost yet. */
  index: number;
  /** The win from there. */
  result: Solved;
  /** True when every later position is proven lost; false when the search gave up on one. */
  proven: boolean;
}

/** The latest of `positions` (oldest first) that the solver wins, or undefined if it wins none. */
export function lastWinnable<S, G extends string>(game: Game<S, G>, positions: readonly Layout<NoInfer<G>>[], options?: SolveOptions): LastWinnable | undefined {
  const solver = new Solver(game);
  let proven = true;
  for (let index = positions.length - 1; index >= 0; index--) {
    const result = solver.solve(positions[index]!, options);
    if (result.outcome === 'solved') return { index, result, proven };
    proven &&= result.outcome === 'unsolvable';
  }
  return undefined;
}
