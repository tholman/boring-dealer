// How hard a winnable deal is, compared with the game's other winnable deals:
// roughly a third each easy, medium and hard. Two ways to tell, and each game
// uses the one that gives the same answer when asked twice:
//
// - 'player': someone who never looks at a face-down card plays the deal many
//   times, mostly taking the move that looks best. The share lost is the score.
// - 'search': where such a player hardly ever wins (FreeCell, Spider with 4
//   suits), how many positions the solver goes through, the middle one of
//   several searches that try moves in slightly different orders.
//
// Seeded, and counted in whole numbers, so every runtime grades alike, and
// whatever budget found the win.

import { mulberry32, type Rng } from './cards/rng.ts';
import type { Layout } from './cards/layout.ts';
import { whole } from './check.ts';
import type { Game } from './game.ts';
import type { Hash64 } from './math/hash.ts';
import { SeenSet } from './search/seen.ts';
import { DEFAULT_MAX_STATES, Solver, type Solved, type SolveOptions, type Unsolved } from './search/solve.ts';

export type Difficulty = 'easy' | 'medium' | 'hard';

/** How a game's deals are graded. */
export interface Grading {
  readonly by: 'player' | 'search';
  /** Scores up to the first are easy, over the second hard. */
  readonly cuts: readonly [number, number];
}

/** For a game that sets no grading of its own: by how often the player loses. */
export const DEFAULT_GRADING: Grading = { by: 'player', cuts: [1 / 3, 2 / 3] };

export interface Graded extends Solved {
  difficulty: Difficulty;
  /** Higher is harder: the share of games lost ('player'), or positions searched ('search'). Compare within one game only. */
  score: number;
  by: Grading['by'];
}

export type GradeResult = Graded | Unsolved;

const PLAYS = 40;
const MAX_TURNS = 600;
/** How far down its list of moves the player's eye wanders. */
const WANDER = 2.5;
const SEARCHES = 7;
/** Each may take this many times the game's own budget, so the hardest deals still differ. */
const ROOM = 4;
/** Chance that a search swaps two neighbouring moves. */
const SWAP = 0.35;

/** Grades deals of one game. Keep one to grade many. */
export class Grader<S, G extends string = string> {
  readonly game: Game<S, G>;
  private readonly solver: Solver<S, G>;
  private readonly seen = new SeenSet();
  private readonly key: Hash64 = { lo: 0, hi: 1 };
  private readonly moves: Int32Array;
  private readonly rank: Float64Array;
  private rng: Rng = mulberry32(0);
  private shuffled: Solver<S, G> | undefined;

  constructor(game: Game<S, G>) {
    this.game = game;
    this.solver = new Solver(game);
    this.moves = new Int32Array(game.maxMoves);
    this.rank = new Float64Array(game.maxMoves);
  }

  /** Solves the deal, and grades it if it can be won. */
  grade(layout: Layout<NoInfer<G>>, options?: SolveOptions): GradeResult {
    const result = this.solver.solve(layout, options);
    return result.outcome === 'solved' ? this.rate(layout, result) : result;
  }

  /** Grades a deal that `solved` already won. */
  rate(layout: Layout<NoInfer<G>>, solved: Solved): Graded {
    const { by, cuts } = this.game.grading ?? DEFAULT_GRADING;
    const score = by === 'player' ? 1 - this.odds(layout) : this.effort(layout);
    return { ...solved, difficulty: score <= cuts[0] ? 'easy' : score <= cuts[1] ? 'medium' : 'hard', score, by };
  }

  /** The share of `plays` games the player wins. */
  odds(layout: Layout<NoInfer<G>>, plays = PLAYS): number {
    whole('plays', plays, 1);
    this.rng = mulberry32(1);
    let won = 0;
    for (let i = 0; i < plays; i++) if (this.play(layout)) won++;
    return won / plays;
  }

  /** One game by the player, who never goes back and never repeats a position. */
  private play(layout: Layout<G>): boolean {
    const { game: g, seen, key, moves, rank } = this;
    const s = g.load(layout);
    seen.clear();
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      for (let f = g.forced?.(s) ?? -1; f >= 0; f = g.forced!(s)) g.play(s, f);
      if (g.won(s)) return true;
      const n = g.moves(s, moves, 0);
      for (let i = 0; i < n; i++) rank[i] = i + this.rng() * WANDER;
      let moved = false;
      for (let left = n; left > 0 && !moved; left--) {
        let best = 0;
        for (let i = 1; i < n; i++) if (rank[i]! < rank[best]!) best = i;
        rank[best] = Infinity;
        const token = g.play(s, moves[best]!);
        g.hash(s, key);
        moved = seen.add(key.lo, key.hi);
        if (!moved) g.undo(s, token);
      }
      if (!moved) return false;
    }
    return false;
  }

  /** Positions a search takes: the middle one of SEARCHES, each with its own shuffle of the move order. */
  private effort(layout: Layout<G>): number {
    const maxStates = ROOM * (this.game.maxStates ?? DEFAULT_MAX_STATES);
    this.shuffled ??= new Solver(this.shuffling());
    const runs: number[] = [];
    for (let i = 0; i < SEARCHES; i++) {
      this.rng = mulberry32(100 + i);
      const r = this.shuffled.solve(layout, { maxStates });
      runs.push(r.outcome === 'solved' ? r.states : maxStates + 1);
    }
    return runs.sort((a, b) => a - b)[SEARCHES >> 1]!;
  }

  /** The same game, its moves offered in a slightly different order each time. */
  private shuffling(): Game<S, G> {
    const { game } = this;
    const { bits } = game;
    const jiggle = (out: Int32Array, at: number, n: number): number => {
      for (let i = at; i + 1 < at + n; i++) {
        if (this.rng() >= SWAP) continue;
        const m = out[i]!;
        out[i] = out[i + 1]!;
        out[i + 1] = m;
      }
      return n;
    };
    // Built on the originals, so everything but moves() is still theirs.
    return Object.assign(Object.create(game) as Game<S, G>, {
      moves: (s: S, out: Int32Array, at: number, brief?: boolean) => jiggle(out, at, game.moves(s, out, at, brief)),
      search: undefined, // the shuffling is in these bits, so nothing faster will do
      bits: bits && Object.assign(Object.create(bits) as typeof bits, { moves: (p: Int32Array, q: number, out: Int32Array, at: number, brief?: boolean) => jiggle(out, at, bits.moves(p, q, out, at, brief)) }),
    });
  }
}

/** Solves and grades one deal. For many, keep a Grader. */
export function grade<S, G extends string>(game: Game<S, G>, layout: Layout<NoInfer<G>>, options?: SolveOptions): GradeResult {
  return new Grader(game).grade(layout, options);
}
