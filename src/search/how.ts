// The ways to search. What each is good at is at Strategy, in solve.ts.

import type { Game } from '../game.ts';

export type How = 'depth-first' | 'best-first' | 'beam';

/** What `auto` means for a game. */
export const usualHow = (g: Pick<Game, 'score' | 'weights'>): How => (!g.score ? 'depth-first' : g.weights?.beam ? 'beam' : 'best-first');

/** How wide a beam starts, for a game that doesn't say. */
export const DEFAULT_BEAM = 16;

/** This many forced moves in a row is a bug in the game. */
export const MAX_FORCED_RUN = 10_000;

// Of an open position, when dead() is asked late: a move of it was tried and failed, or dead() has said no.
export const FRESH = 0;
export const TRIED = 1;
export const ASKED = 2;

/** Random numbers that are the same every time. */
export class Dice {
  private x: number;

  constructor(seed: number) {
    this.x = seed;
  }

  /** 32 bits. */
  roll(): number {
    this.x ^= this.x << 13;
    this.x ^= this.x >>> 17;
    this.x ^= this.x << 5;
    return this.x >>> 0;
  }

  /** From 0 up to `sides` - 1. For few sides: from a roll's high bits. */
  below(sides: number): number {
    return (this.roll() >>> 8) % sides;
  }
}

/** What to add to the scores: nothing on the first try, up to `most` after. A deal gets the same every time. */
export class Shake {
  private readonly most: number;
  private on = false;
  private readonly dice = new Dice(0x9e3779b9);

  constructor(most = 0) {
    this.most = most;
  }

  start(): void {
    this.on = this.most > 0;
  }

  next(): number {
    if (!this.on) return 0;
    return Math.floor((this.dice.roll() * this.most) / 2 ** 32);
  }
}

/**
 * What a try likes: a number from -most to most for each suit (S, H, D, C), then for seven columns. Nothing on the
 * first try, then a new mood for every one. A deal gets the same every time.
 */
export class Mood {
  readonly likes = new Int32Array(11);
  on = false;
  private readonly most: number;
  private readonly dice = new Dice(0x2545f491);

  constructor(most = 0) {
    this.most = most;
  }

  next(): void {
    if (this.most === 0) return;
    this.on = true;
    for (let i = 0; i < this.likes.length; i++) this.likes[i] = (this.dice.roll() % (2 * this.most + 1)) - this.most;
  }
}

/**
 * Where a try of a beam starts: mostly at the start, or, `back` times in a hundred, at a random place along the line of the try
 * that scored best so far. A line is its places, from the start on.
 */
export class Back<Place> {
  private readonly back: number;
  private readonly dice = new Dice(0x12345677);
  private line: Place[] = [];
  private record = Infinity;

  constructor(back = 0) {
    this.back = back;
  }

  /** The places to go through first, none for the start. Not one that's `lost`. */
  next(lost: (place: Place) => boolean): Place[] {
    const { line, dice } = this;
    if (line.length < 2 || dice.below(100) >= this.back) return [];
    let from = dice.below(line.length);
    while (from > 0 && lost(line[from]!)) from--;
    return line.slice(1, from + 1);
  }

  /** A try is over: its best score, and its line, last place first. */
  done(best: number, line: () => Place[]): void {
    if (this.back === 0 || best > this.record) return;
    this.record = best;
    this.line = line().reverse();
  }
}
