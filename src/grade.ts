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
import type { PackedSearch, SearchType } from './search/bit-search.ts';
import { IntStack } from './search/ints.ts';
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
/** Turns before a game is called lost. MAX_TURNS in wasm/src/search.rs too. */
const MAX_TURNS = 600;
/** How far down its list of moves the player's eye wanders. WANDER there. */
const WANDER = 2.5;
const SEARCHES = 7;
/** Of the searches: the middle one is no higher than a number once this many aren't. */
const HALF = (SEARCHES + 1) / 2;
/** Each may take this many times the game's own budget, so the hardest deals still differ. */
const ROOM = 4;
/** Chance that a search swaps two neighbouring moves. SWAP in wasm/src/search.rs. */
const SWAP = 0.35;

/** Grades deals of one game. Keep one to grade many. */
export class Grader<S, G extends string = string> {
  readonly game: Game<S, G>;
  private readonly solver: Solver<S, G>;
  /** The game's search, which may know how to play the player's games too. */
  private readonly packed: PackedSearch<S> | undefined;
  private readonly seen = new SeenSet(1 << 11); // room for MAX_TURNS, and no more to wipe
  private readonly key: Hash64 = { lo: 0, hi: 1 };
  private readonly moves: Int32Array;
  private readonly rank: Float64Array;
  private readonly tokens = new IntStack();
  private rng: Rng = mulberry32(0);
  private swaps = 0; // the seed of a search's swaps
  private swapping: Solver<S, G> | undefined;

  constructor(game: Game<S, G>) {
    this.game = game;
    this.solver = new Solver(game);
    this.packed = game.bits && game.search && new game.search(game.bits, game.maxMoves, { weights: game.weights });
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

  /** The difficulty that rate() gives a deal that can be won, without the score: quicker, as it stops once that's settled. */
  level(layout: Layout<NoInfer<G>>): Difficulty {
    const { by, cuts } = this.game.grading ?? DEFAULT_GRADING;
    if (by === 'player') {
      const [easy, medium] = [enough(cuts[0]), enough(cuts[1])];
      const won = this.wins(layout, PLAYS, easy, medium);
      return won >= easy ? 'easy' : won >= medium ? 'medium' : 'hard';
    }
    let easy = 0;
    let hard = 0;
    for (let left = SEARCHES - 1; ; left--) {
      const states = this.search(layout, SEARCHES - 1 - left, Math.max(1, Math.floor(cuts[1])));
      if (states <= cuts[0]) easy++;
      else if (states > cuts[1]) hard++;
      if (easy >= HALF) return 'easy';
      if (hard >= HALF) return 'hard';
      if (easy + left < HALF && hard + left < HALF) return 'medium';
    }
  }

  /** Is level() this? Quicker still for easy and hard, where only one of the cuts matters. */
  is(difficulty: Difficulty, layout: Layout<NoInfer<G>>): boolean {
    if (difficulty === 'medium') return this.level(layout) === 'medium';
    const { by, cuts } = this.game.grading ?? DEFAULT_GRADING;
    const hard = difficulty === 'hard';
    const cut = cuts[hard ? 1 : 0];
    if (by === 'player') {
      const need = enough(cut);
      const under = this.wins(layout, PLAYS, need, need) >= need;
      return under !== hard;
    }
    let over = 0;
    for (let i = 0; over < HALF && i - over < HALF; i++) if (this.search(layout, i, Math.max(1, Math.floor(cut))) > cut) over++;
    const under = over < HALF;
    return under !== hard;
  }

  /** The share of `plays` games the player wins. */
  odds(layout: Layout<NoInfer<G>>, plays = PLAYS): number {
    whole('plays', plays, 1);
    return this.wins(layout, plays) / plays;
  }

  /** Games the player wins, of `plays`. With `easy`, it stops once it's settled whether there will be that many, or `medium`, or fewer. */
  private wins(layout: Layout<G>, plays: number, easy = 0, medium = 0): number {
    const s = this.game.load(layout);
    const quick = this.packed?.plays?.(s, plays, easy, medium);
    if (quick !== undefined) return quick;
    this.rng = mulberry32(1);
    let won = 0;
    for (let left = plays - 1; left >= 0; left--) {
      if (this.play(s)) won++;
      if (easy > 0 && (won >= easy || won + left < medium || (won >= medium && won + left < easy))) break;
    }
    return won;
  }

  /** One game by the player, who never goes back and never repeats a position. Leaves `s` as it was. */
  private play(s: S): boolean {
    const { game: g, tokens } = this;
    this.seen.clear();
    let won = false;
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      for (let f = g.forced?.(s) ?? -1; f >= 0; f = g.forced!(s)) tokens.push(g.play(s, f));
      won = g.won(s);
      if (won || !this.turn(s)) break;
    }
    while (tokens.length > 0) g.undo(s, tokens.pop());
    return won;
  }

  /** The player's next move. False when there is none to somewhere new. */
  private turn(s: S): boolean {
    const { game: g, seen, key, moves, rank, tokens } = this;
    const n = g.moves(s, moves, 0);
    for (let i = 0; i < n; i++) rank[i] = i + this.rng() * WANDER;
    for (let left = n; left > 0; left--) {
      let best = 0;
      for (let i = 1; i < n; i++) if (rank[i]! < rank[best]!) best = i;
      rank[best] = Infinity;
      const token = g.play(s, moves[best]!);
      g.hash(s, key);
      if (seen.add(key.lo, key.hi)) {
        tokens.push(token);
        return true;
      }
      g.undo(s, token);
    }
    return false;
  }

  /** Positions a search takes: the middle one of SEARCHES, each with its own shuffle of the move order. */
  private effort(layout: Layout<G>): number {
    const runs: number[] = [];
    let most = Infinity;
    for (let i = 0; i < SEARCHES; i++) {
      runs.push(this.search(layout, i, most));
      runs.sort((a, b) => a - b);
      most = runs[HALF - 1] ?? most; // the middle one can't be higher, so no search needs to go on for longer
    }
    return runs[HALF - 1]!;
  }

  /** Positions search `i` takes, or more than `most`. */
  private search(layout: Layout<G>, i: number, most: number): number {
    const maxStates = Math.min(Math.max(1, most), ROOM * (this.game.maxStates ?? DEFAULT_MAX_STATES));
    this.swapping ??= new Solver(this.swapped());
    this.swaps = 100 + i;
    this.rng = mulberry32(this.swaps);
    const { outcome, states } = this.swapping.solve(layout, { maxStates });
    return outcome === 'solved' ? states : maxStates + 1;
  }

  /** The same game, its moves offered in a slightly different order each time. */
  private swapped(): Game<S, G> {
    const { game } = this;
    const { bits, search: Search } = game;
    const jiggle = (out: Int32Array, at: number, n: number): number => {
      for (let i = at; i + 1 < at + n; i++) {
        if (this.rng() >= SWAP) continue;
        const m = out[i]!;
        out[i] = out[i + 1]!;
        out[i + 1] = m;
      }
      return n;
    };
    const swaps = () => this.swaps;
    // Built on the originals, so everything but moves() is still theirs.
    return Object.assign(Object.create(game) as Game<S, G>, {
      moves: (s: S, out: Int32Array, at: number, brief?: boolean) => jiggle(out, at, game.moves(s, out, at, brief)),
      bits: bits && Object.assign(Object.create(bits) as typeof bits, { moves: (p: Int32Array, q: number, out: Int32Array, at: number, brief?: boolean) => jiggle(out, at, bits.moves(p, q, out, at, brief)) }),
      // It swaps by itself, from the same seed.
      search:
        Search &&
        class extends Search {
          constructor(...[g, maxMoves, parts]: ConstructorParameters<SearchType<S>>) {
            super(g, maxMoves, { ...parts, swaps });
          }
        },
      hopeless: undefined, // it can be won, or it wouldn't be graded
    });
  }
}

/** Games of PLAYS to win for a score of no more than `cut`. */
function enough(cut: number): number {
  let won = 0;
  while (1 - won / PLAYS > cut) won++;
  return won;
}

/** Solves and grades one deal. For many, keep a Grader. */
export function grade<S, G extends string>(game: Game<S, G>, layout: Layout<NoInfer<G>>, options?: SolveOptions): GradeResult {
  return new Grader(game).grade(layout, options);
}
