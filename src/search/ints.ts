// Lists of whole numbers that grow, and never give their room back: what the searches keep everything in.

export type Ints = Int32Array<ArrayBuffer>;

/** `a`, or a copy with room for `need`, at least twice as long. */
export function grown(a: Ints, need: number): Ints {
  if (need <= a.length) return a;
  const next = new Int32Array(Math.max(need, a.length * 2));
  next.set(a);
  return next;
}

/** A stack. */
export class IntStack {
  data = new Int32Array(256);
  length = 0;

  push(x: number): void {
    if (this.length === this.data.length) this.reserve(this.length + 1);
    this.data[this.length++] = x;
  }

  pop(): number {
    return this.data[--this.length]!;
  }

  get top(): number {
    return this.data[this.length - 1]!;
  }

  reserve(n: number): void {
    this.data = grown(this.data, n);
  }
}

/** Min-heap of tree nodes by (score, node id): ties pop oldest first, deterministically. */
export class NodeHeap {
  private score = new Int32Array(1024);
  private node = new Int32Array(1024);
  length = 0;

  clear(): void {
    this.length = 0;
  }

  push(score: number, node: number): void {
    this.score = grown(this.score, this.length + 1);
    this.node = grown(this.node, this.length + 1);
    const { score: sc, node: nd } = this;
    let i = this.length++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (sc[p]! < score || (sc[p] === score && nd[p]! < node)) break;
      sc[i] = sc[p]!;
      nd[i] = nd[p]!;
      i = p;
    }
    sc[i] = score;
    nd[i] = node;
  }

  pop(): number {
    const { score: sc, node: nd } = this;
    const out = nd[0]!;
    const n = --this.length;
    const s = sc[n]!;
    const x = nd[n]!;
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && (sc[c + 1]! < sc[c]! || (sc[c + 1] === sc[c] && nd[c + 1]! < nd[c]!))) c++;
      if (s < sc[c]! || (s === sc[c] && x < nd[c]!)) break;
      sc[i] = sc[c]!;
      nd[i] = nd[c]!;
      i = c;
    }
    sc[i] = s;
    nd[i] = x;
    return out;
  }
}
