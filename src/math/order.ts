// The order moves are tried in: a game's heuristic. A game adds each
// candidate with a priority, lower first, and takes them out sorted, ties in
// the order they went in, so the order is the same in every runtime.
// Insertion sort: lists are short, and it is stable and allocation-free.

export class MoveList {
  private readonly moves: Int32Array;
  private readonly prio: Int32Array;
  /** Moves added since the last writeTo(). */
  length = 0;

  constructor(max: number) {
    this.moves = new Int32Array(max);
    this.prio = new Int32Array(max);
  }

  add(move: number, priority: number): void {
    this.moves[this.length] = move;
    this.prio[this.length++] = priority;
  }

  /** Writes the moves into `out` from `at`, lowest priority first, and empties the list. Returns how many. */
  writeTo(out: Int32Array, at: number): number {
    const { moves, prio } = this;
    const n = this.length;
    for (let i = 1; i < n; i++) {
      const m = moves[i]!;
      const p = prio[i]!;
      let j = i - 1;
      while (j >= 0 && prio[j]! > p) {
        moves[j + 1] = moves[j]!;
        prio[j + 1] = prio[j]!;
        j--;
      }
      moves[j + 1] = m;
      prio[j + 1] = p;
    }
    for (let i = 0; i < n; i++) out[at + i] = moves[i]!; // no subarray: nothing allocated per position
    this.length = 0;
    return n;
  }
}
