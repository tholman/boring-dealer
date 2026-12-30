// Winning lines found without dead(), to hold it against: a position on the way
// to a win is never lost, so dead() must say no at every one.

import type { Layout } from '../src/cards/layout.ts';
import type { Game } from '../src/game.ts';
import { Solver } from '../src/search/solve.ts';

export interface Lines<S> {
  /** The moves of a win from here, or undefined when none was found. */
  win(layout: Layout, maxStates: number): number[] | undefined;
  /** Walks a win and dumps the first position dead() gives up on, if any. */
  wrong(layout: Layout, moves: number[]): string | undefined;
  readonly game: Game<S>;
}

export function lines<S>(game: Game<S>): Lines<S> {
  let line: number[] = [];
  let won: number[] = [];
  // Built on the game, so that everything but these is still its own.
  const blind: Game<S> = Object.assign(Object.create(game) as Game<S>, {
    bits: undefined,
    dead: undefined,
    deadLate: undefined,
    load: (layout: Layout) => ((line = []), game.load(layout)),
    play: (s: S, m: number) => (line.push(m), game.play(s, m)),
    undo: (s: S, token: number) => (line.pop(), game.undo(s, token)),
    won: (s: S) => game.won(s) && ((won = [...line]), true),
  });
  const solver = new Solver(blind);
  return {
    game,
    win: (layout, maxStates) => (solver.solve(layout, { maxStates }).outcome === 'solved' ? won : undefined),
    wrong(layout, moves) {
      const s = game.load(layout);
      for (const m of moves) {
        if (game.dead?.(s)) return game.dump(s);
        game.play(s, m);
      }
      return undefined;
    },
  };
}
