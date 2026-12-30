// The packed twin of a Game: the same rules, moves and order, on positions
// that are a few 32-bit integers. A position lives at p[q .. q + words) of one
// big Int32Array, so the search copies it instead of undoing moves, and its
// key is the whole position, compared exactly: no hash collisions.
//
// A twin must match its Game exactly: the same move integers in the same
// order, the same forced moves, score, dead and won, and two positions share a
// key exactly when the Game says they play the same. test/check-bits.ts checks that
// in lockstep; the solver then gives the same answers either way, only faster.

export interface BitGame<S = unknown> {
  /** Integers per position. */
  readonly words: number;
  /** Integers per key. */
  readonly keyWords: number;
  /**
   * Writes the Game's loaded state `s` at p[q..], and fills any tables that
   * stay fixed for the deal. False when the position doesn't fit the packing
   * (an odd hand-made layout): the solver then uses the Game itself.
   */
  load(s: S, p: Int32Array, q: number): boolean;
  moves(p: Int32Array, q: number, out: Int32Array, at: number, brief?: boolean): number;
  /** Plays `move` in place. There is no undo: the search keeps copies. */
  play(p: Int32Array, q: number, move: number): void;
  forced?(p: Int32Array, q: number): number;
  won(p: Int32Array, q: number): boolean;
  dead?(p: Int32Array, q: number): boolean;
  blurs?(p: Int32Array, q: number): boolean;
  /** As the Game's. */
  readonly deadLate?: boolean;
  score?(p: Int32Array, q: number): number;
  mood?(p: Int32Array, q: number, likes: Int32Array): number;
  /** Writes the exact key at out[at .. at + keyWords). */
  key(p: Int32Array, q: number, out: Int32Array, at: number): void;
}
