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
  /** True when every later position is proven lost; false when one was too hard to tell. */
  proven: boolean;
}

/**
 * The latest of `positions` that the solver wins, or undefined if it wins none. They're one game's, oldest first: once
 * one is lost so are all after it, so it takes longer and longer steps back, and then closes in.
 */
export function lastWinnable<S, G extends string>(game: Game<S, G>, positions: readonly Layout<NoInfer<G>>[], options?: SolveOptions, solver = new Solver(game)): LastWinnable | undefined {
  let lost = positions.length; // from here on, all are lost
  const look = (index: number) => {
    const result = solver.solve(positions[index]!, options);
    if (result.outcome === 'unsolvable') lost = Math.min(lost, index);
    return result;
  };
  /** The latest win from `from` up to `to`, looking in the middle first. */
  const within = (from: number, to: number): { index: number; result: Solved } | undefined => {
    if (from >= to) return undefined;
    const index = (from + to) >> 1;
    const result = look(index);
    if (result.outcome === 'solved') return within(index + 1, to) ?? { index, result };
    return (result.outcome === 'gave-up' ? within(index + 1, to) : undefined) ?? within(from, index);
  };

  let step = 1;
  for (let to = positions.length; to > 0; ) {
    const index = Math.max(0, to - step);
    const result = look(index);
    // Lost says it for all after it too. Otherwise one of those stepped over may be a win.
    const later = result.outcome === 'unsolvable' ? undefined : within(index + 1, to);
    const last = later ?? (result.outcome === 'solved' ? { index, result } : undefined);
    if (last) return { ...last, proven: lost === last.index + 1 };
    to = index;
    step = result.outcome === 'unsolvable' ? step * 2 : 1;
  }
  return undefined;
}
