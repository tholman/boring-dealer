// The contract between a game and the search. A game owns everything about
// its rules and its state's shape; the search owns everything about order of
// exploration, budgets and bookkeeping. Neither reaches into the other.
//
// States are mutable and moves are integers: play() changes the state in
// place and returns a token that undo() uses to put it back exactly. That
// keeps the search free of allocation per position, which is most of the
// speed. Every method must be deterministic: same state in, same answer out,
// in every runtime (no Math.random, no clocks, no iteration over hashed keys).

import type { SearchType } from './search/bit-search.ts';
import type { BitGame } from './bit-game.ts';
import type { Hash64 } from './math/hash.ts';
import type { Deals } from './cards/deck.ts';
import type { Layout } from './cards/layout.ts';
import type { Grading } from './grade.ts';
import type { Step } from './cards/step.ts';
import type { StockRule } from './moves.ts';

/**
 * After `at` positions, if the best score() so far is still `score` or worse, the deal looks lost. So a depth-first search
 * through everything gets up to `most` positions. If it comes to the end, the deal is lost for sure. If not, the beam
 * goes on, and doesn't ask again.
 */
export interface Gloom {
  readonly at: number;
  readonly score: number;
  readonly most: number;
}

export interface Weights {
  readonly score: number;
  readonly depth: number;
  readonly newest?: boolean;
  /** Search in a beam, this many positions wide to begin with: see `beam` in search/solve.ts. */
  readonly beam?: number;
  /** A beam: tries at each width before it gets twice as wide (1). Best-first: tries with `patience`, before one that never gives up. */
  readonly tries?: number;
  /**
   * Best-first starts over after this many positions (0: it never does). Most wins come soon, and the rest
   * mostly come sooner by another way than by going on.
   */
  readonly patience?: number;
  /** After the first try, a random part of this is added to every score, or each try would look at much the same positions (0). */
  readonly shake?: number;
  /** Asks hopeless(), once, after this many positions without a win (0: never). Not depth-first. */
  readonly doubt?: number;
  /** A beam adds this to a position's score for every earlier try that went through it, or the tries wear one path (0). */
  readonly worn?: number;
  /**
   * A beam: from the second try on, every try is in a mood, liking and disliking each suit and column by up to this much (0: never).
   * Shaking makes tries that differ a little everywhere. Moods make tries that want different things.
   */
  readonly mood?: number;
  /**
   * A beam: of a hundred tries after the first, this many don't start at the start. They go back to a random place along the line
   * of the try that scored best so far, and go on from there (0: none).
   */
  readonly back?: number;
  /**
   * A beam: when to stop and check if the deal is lost, soonest first, two at most. See Gloom. Only for a game whose
   * moves are complete, and not by the clock: that has whole().
   */
  readonly glooms?: readonly Gloom[];
  /** A beam: asks moves() for the `brief` list, but for one try in so many (0: never). */
  readonly brief?: number;
}

/** `S` is the game's own state; `G` the layout groups it reads. */
export interface Game<S = unknown, G extends string = string> extends Deals<G> {
  /** Stable name, e.g. `"klondike-draw3"`. */
  readonly id: string;
  /** The layout groups it reads. load() throws on any other. */
  readonly groups: readonly G[];
  /** The budget a solve gets when it names none: enough to win most winnable deals quickly. */
  readonly maxStates?: number;
  /** Where dealing from the stock puts the cards. Needed by a game whose steps() deal or redeal. */
  readonly stock?: StockRule;
  /** How grade() tells its easy deals from its hard ones. Default: how often a player who can't see face-down cards loses. */
  readonly grading?: Grading;
  /** Most moves moves() can ever write for one position: the search's buffer size. */
  readonly maxMoves: number;
  /**
   * False when moves() or forced() may leave out every winning line (a
   * greedy option traded for speed): exhausting the search then proves
   * nothing, and the solver says 'gave-up' instead of 'unsolvable'.
   * Solutions stay legal either way. Default true.
   */
  readonly complete?: boolean;

  /** Builds a search state from a public layout. Throws on a malformed one. */
  load(layout: Layout<G>): S;

  /**
   * Writes the legal moves at `s` into `out` from index `at`, most promising
   * first, and returns how many. Order is the search's only guide, so it is
   * where a game's heuristics live. May leave out moves that can never help
   * (a king to an empty column from the bottom of another), never ones that can.
   * With `brief` it may leave out ones that hardly ever help, too: see `weights.brief`.
   */
  moves(s: S, out: Int32Array, at: number, brief?: boolean): number;

  /** Plays `move` in place. Returns a token for undo(). */
  play(s: S, move: number): number;

  /** Exactly reverses the play() that returned `token`. */
  undo(s: S, token: number): void;

  /**
   * A move the search may make at once without trying alternatives, or -1:
   * only moves that can never make a winnable position unwinnable (safe
   * autoplay to the foundations). The search plays these after every move.
   */
  forced?(s: S): number;

  won(s: S): boolean;

  /**
   * True when the position can never be won (a counting bound, a card that
   * can never move, ...). Optional. The search drops a dead position as soon
   * as it is reached: never expanded, never queued, not counted against the
   * budget. Must only say true when no line from here wins.
   */
  dead?(s: S): boolean;

  /**
   * True where hash() may have taken two positions for one that don't play the same. Running out of moves
   * then proves nothing, if the search came by one of these: it says 'gave-up'. For what is far too rare to be worth a longer key.
   */
  blurs?(s: S): boolean;

  /**
   * As dead(), for a position the search starts from, and far too slow to ask of
   * any other. Asked once, after `weights.doubt` positions. Its yes is a proof,
   * whatever `complete` says.
   */
  hopeless?(s: S): boolean;

  /**
   * For a dead() that is slow. A depth-first search then asks it only of an
   * open position whose try has just failed, not of every one it reaches, and
   * when the answer is yes, of the ones above it too, halving its way to the
   * first that is lost.
   */
  readonly deadLate?: boolean;

  /**
   * This game with every line in it, itself if it has them all. When a timed
   * search has used up a quarter of its time, the rest goes to this one, depth-first:
   * a beam finds wins soonest, but goes round and round a deal that is lost.
   */
  whole?(): Game<S, G>;

  /**
   * How far the position looks from a win, lower is closer (integers keep
   * ties exact). Optional: a game with a score is searched best-first by
   * default, one without depth-first.
   */
  score?(s: S): number;
  /**
   * What a try in a mood adds to the score, when `weights.mood` is set. `likes` has a number for each suit, then for
   * each column: see Mood in search/how.ts.
   */
  mood?(s: S, likes: Int32Array): number;

  /**
   * How best-first ranks a position: score * weights.score + moves chosen so
   * far * weights.depth. Without it, the score alone. Some depth keeps the
   * search from chasing one long line; too much and it never gets anywhere
   * (TriPeaks), so tune it per game. Equal ranks go oldest first, or with
   * `newest`, newest first.
   */
  readonly weights?: Weights;

  /**
   * The position's key. Two states that play the same from here on may share
   * a key (columns in another order, say), which prunes the search; two that
   * play differently must not. `out.hi` must not be 0.
   */
  hash(s: S, out: Hash64): void;

  /** Appends the public steps for `move` to `out`. Called just before play(s, move). */
  steps(s: S, move: number, out: Step[]): void;

  /**
   * The same game on packed positions (bit-game.ts), for speed. Optional:
   * the solver uses it when it is there, and its answers never depend on it.
   */
  readonly bits?: BitGame<S>;

  /**
   * The search to run `bits` on, when not the shared one. The JavaScript engine
   * tunes a function to the calls it sees, so a search that one game has to
   * itself is faster; the build gives each built-in game its own copy. The built-in
   * games' is WebAssembly, where there is any.
   */
  readonly search?: SearchType<S>;

  /** Exact, readable text of the state, for tests and debugging. Not canonical. */
  dump(s: S): string;
}
