// When a search gives up: after so many positions, or after so long. Only the
// first is the same on every computer. A search checks `stop` anyway, so when
// it's timed that comes every few positions, and only then is the clock read.

declare const performance: { now(): number } | undefined;

const now = (): number => (typeof performance === 'undefined' ? Date.now() : performance.now());

/** Positions between two looks at the clock. */
export const SLICE = 256;
/** A timed search gives up here however long it still has: it remembers what it has seen, and memory runs out too. In search.rs as well. */
const MOST = 2 ** 22;

let end = Infinity;

/** Starts the clock for the next search. One runs at a time. */
export function startClock(ms: number): void {
  end = now() + ms;
}

/** Is the time up? */
export const late = (): boolean => now() >= end;

export class Budget {
  /** Ask over() from this many positions on. */
  stop: number;
  private readonly max: number;
  readonly timed: boolean;

  constructor(maxStates: number, timed: boolean) {
    this.max = maxStates;
    this.timed = timed;
    this.stop = timed ? Math.min(maxStates, SLICE) : maxStates;
  }

  /** At `stop`: is that it? If not, `stop` moves on. */
  over(states: number): boolean {
    if (states >= this.max || !this.timed || states >= MOST || late()) return true;
    this.stop = Math.min(this.max, states + SLICE);
    return false;
  }
}
