// What people use: a dealer for one game, and everything you can ask it.
// The work is done by pick, solve, hint, grade and last-winnable; this gives
// them one shape and plain words.

import type { Deal as Dealt, Layout, LayoutCard } from './cards/layout.ts';
import { seedOf, type Seed } from './check.ts';
import type { Game } from './game.ts';
import { Grader, type Difficulty } from './grade.ts';
import { hint } from './hint.ts';
import { lastWinnable } from './last-winnable.ts';
import { tell, type Move } from './moves.ts';
import { DEFAULT_TRIES, pick, type Picked, type PickOptions } from './pick.ts';
import { Solver, type SolveResult } from './search/solve.ts';

/** Named groups of piles, each pile's top card last. A card is `'10H'`, `'~10H'` face down, or `{ rank, suit, faceUp }`. */
export type Table<G extends string = string> = Layout<G>;

/** A shuffled game, laid out. Nobody has checked it can be won. */
export interface Shuffled<G extends string = string> {
  /** Deals this game again. */
  seed: number;
  table: Dealt<G>;
}

/** A game that can be won. */
export interface Deal<G extends string = string> extends Shuffled<G> {
  /** Every move of a win. */
  solution: Move[];
  /** Only when you asked for one. */
  difficulty?: Difficulty;
}

export type Result =
  /** `moves` wins it. */
  | { result: 'won'; moves: Move[]; searched: number }
  /** Proven: nobody can win from here. */
  | { result: 'lost'; moves?: undefined; searched: number }
  /** No win found within the limit. */
  | { result: 'unsure'; moves?: undefined; searched: number };

export interface Limit {
  /** Positions to search before giving up. Each game has a sensible one of its own. */
  limit?: number;
}

export interface SolveOptions extends Limit {
  /**
   * Milliseconds to search before giving up. Default 100, unless you give a `limit`. A quicker computer gets further,
   * so for the same answer everywhere use `limit`.
   */
  ms?: number;
}

export interface DealOptions<G extends string = string> extends Limit {
  difficulty?: Difficulty;
  /** Games to try before it throws. Default 1,000. */
  tries?: number;
  /** A last check of your own on a game that can be won. */
  accept?(deal: Deal<G>): boolean;
}

export interface HintOptions extends Limit {
  /** Ways of guessing the face-down cards. More is slower and steadier. Default 20. */
  guesses?: number;
}

export interface OddsOptions {
  /** Games to play. More is slower and steadier. Default 40. */
  plays?: number;
}

export interface LastWinnable {
  /** Its place in the tables you gave. */
  index: number;
  /** A win from there. */
  moves: Move[];
  /** Every later table is proven lost, and not just too hard to tell. */
  proven: boolean;
}

export interface Dealer<G extends string = string> {
  /** The rules, for the searches in boring-dealer/kit. */
  readonly game: Game<any, G>;
  /** A game that can be won. The same seed always deals the same one; no seed, any one. */
  deal(seed?: Seed, options?: DealOptions<NoInfer<G>>): Deal<G>;
  /** Any game at all, even one nobody can win. */
  shuffle(seed?: Seed): Shuffled<G>;
  /** Lays out a pack in your own order, first card first. */
  layOut(cards: readonly LayoutCard[]): Dealt<G>;
  /** Can this be won, and how? */
  solve(table: Table<NoInfer<G>>, options?: SolveOptions): Result;
  /** A good next move, without looking at face-down cards. Null when it can't find one. */
  hint(table: Table<NoInfer<G>>, options?: HintOptions): Move | null;
  /** How hard it is, or null when it couldn't be won. */
  difficulty(table: Table<NoInfer<G>>, options?: Limit): Difficulty | null;
  /** How often a so-so player who can't see face-down cards wins it, 0 to 1. For comparing deals of one game. */
  odds(table: Table<NoInfer<G>>, options?: OddsOptions): number;
  /** The last of these tables, oldest first, that could still be won. Null when none could. */
  lastWinnable(tables: readonly Table<NoInfer<G>>[], options?: Limit): LastWinnable | null;
}

/** Long enough to settle nearly every deal, and hardly any need it. */
const SOLVE_MS = 100;

const RESULTS = { solved: 'won', unsolvable: 'lost', 'gave-up': 'unsure' } as const;

const anySeed = (): number => Math.floor(Math.random() * 2 ** 32);

/** A dealer for a game of your own. The built-in games come with theirs. */
export function dealerFor<S, G extends string>(game: Game<S, G>): Dealer<G> {
  let solver: Solver<S, G> | undefined; // kept between calls: it holds on to its memory
  let grader: Grader<S, G> | undefined;
  const states = ({ limit }: Limit = {}) => (limit === undefined ? {} : { maxStates: limit });
  const moves = (table: Table<G>, result: SolveResult): Move[] => tell(game, table as Layout, result.steps ?? []);

  return {
    game,

    deal(seed = anySeed(), { difficulty, tries = DEFAULT_TRIES, accept, ...limit } = {}) {
      let deal: Deal<G> | undefined;
      solver ??= new Solver(game);
      if (difficulty) grader ??= new Grader(game);
      const options = {
        ...states(limit),
        tries,
        ...(difficulty && { difficulty }),
        accept({ seed, layout, result }: Picked<G>) {
          deal = { seed, table: layout, solution: moves(layout, result), ...(difficulty && { difficulty }) };
          if (!accept || accept(deal)) return true;
          deal = undefined;
          return false;
        },
      } satisfies PickOptions<G>;
      pick(game, seed, options, { solver, grader });
      if (!deal) throw new Error(`boring-dealer: none of ${tries} games of ${game.id} would do`);
      return deal;
    },

    shuffle(seed = anySeed()) {
      const number = seedOf(seed);
      return { seed: number, table: game.deal(number) };
    },

    layOut: (cards) => game.dealCards(cards),

    solve(table, options = {}) {
      const { limit, ms = limit === undefined ? SOLVE_MS : undefined } = options;
      solver ??= new Solver(game);
      const r = solver.solve(table, { ...states({ limit }), ...(ms !== undefined && { ms }) });
      const result = RESULTS[r.outcome];
      return result === 'won' ? { result, moves: moves(table, r), searched: r.states } : { result, searched: r.states };
    },

    hint(table, { guesses, ...limit } = {}) {
      const [best] = hint(game, table, { ...states(limit), ...(guesses !== undefined && { samples: guesses }), best: true }, (solver ??= new Solver(game)));
      return best ? tell(game, table as Layout, [best.step])[0]! : null;
    },

    difficulty(table, options) {
      grader ??= new Grader(game);
      solver ??= new Solver(game);
      return solver.solve(table, states(options)).outcome === 'solved' ? grader.level(table) : null;
    },

    odds(table, { plays } = {}) {
      grader ??= new Grader(game);
      return grader.odds(table, plays);
    },

    lastWinnable(tables, options) {
      const last = lastWinnable(game, tables, states(options), (solver ??= new Solver(game)));
      return last ? { index: last.index, moves: moves(tables[last.index]!, last.result), proven: last.proven } : null;
    },
  };
}
