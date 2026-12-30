// The best-first queue for small integer scores: one first-in, first-out list
// per score, so push and pop cost a few reads where a heap walks a tree. Nodes
// are numbered as they are pushed, so the order is exactly the heap's: lowest
// score, then oldest.

export class Buckets {
  private head = new Int32Array(256).fill(-1);
  private tail = new Int32Array(256);
  private link = new Int32Array(1024);
  private base = 0; // the score of bucket 0
  private low = 0;
  private started = false;
  length = 0;
  private readonly newest: boolean;

  /** `newest`: equal scores come out newest first, instead of oldest. */
  constructor(newest = false) {
    this.newest = newest;
  }

  clear(): void {
    this.head.fill(-1);
    this.length = 0;
    this.started = false;
  }

  push(score: number, node: number): void {
    if (!this.started) {
      this.base = score - (this.head.length >> 1);
      this.low = score - this.base;
      this.started = true;
    }
    let b = score - this.base;
    if (b < 0 || b >= this.head.length) {
      this.widen(score);
      b = score - this.base;
    }
    if (node >= this.link.length) {
      const link = new Int32Array(Math.max(node + 1, this.link.length * 2));
      link.set(this.link);
      this.link = link;
    }
    if (this.newest) {
      this.link[node] = this.head[b]!;
      this.head[b] = node;
    } else {
      this.link[node] = -1;
      if (this.head[b]! < 0) this.head[b] = node;
      else this.link[this.tail[b]!] = node;
      this.tail[b] = node;
    }
    if (b < this.low) this.low = b;
    this.length++;
  }

  /** The oldest node of the lowest score, or the newest. The queue must not be empty. */
  pop(): number {
    const { head } = this;
    let b = this.low;
    while (head[b]! < 0) b++;
    this.low = b;
    const node = head[b]!;
    head[b] = this.link[node]!;
    this.length--;
    return node;
  }

  private widen(score: number): void {
    const old = this.head.length;
    const from = Math.min(this.base, score);
    const to = Math.max(this.base + old, score + 1);
    const n = (to - from) * 2;
    const base = from - ((n - (to - from)) >> 1);
    const head = new Int32Array(n).fill(-1);
    const tail = new Int32Array(n);
    head.set(this.head, this.base - base);
    tail.set(this.tail, this.base - base);
    this.low += this.base - base;
    this.head = head;
    this.tail = tail;
    this.base = base;
  }
}
