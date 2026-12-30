// Visited positions: 64-bit keys in an open-addressing table, 8 bytes a slot,
// kept at most half full. Membership never depends on the table's size, so a
// search sees the same answers in every runtime.

export class SeenSet {
  private lo: Uint32Array;
  private hi: Uint32Array; // 0 marks an empty slot (keys always have hi != 0)
  private mask: number;
  private readonly initial: number;
  size = 0;

  constructor(initialSlots = 1 << 16) {
    let n = 16;
    while (n < initialSlots) n <<= 1;
    this.initial = n;
    this.lo = new Uint32Array(n);
    this.hi = new Uint32Array(n);
    this.mask = n - 1;
  }

  /** Adds the key; false if it was already there. */
  add(lo: number, hi: number): boolean {
    if (!this.insert(lo >>> 0, hi >>> 0)) return false;
    if (++this.size * 2 > this.mask) this.grow();
    return true;
  }

  has(lo: number, hi: number): boolean {
    lo >>>= 0;
    hi >>>= 0;
    for (let i = this.slot(lo, hi); ; i = (i + 1) & this.mask) {
      const h = this.hi[i]!;
      if (h === 0) return false;
      if (h === hi && this.lo[i] === lo) return true;
    }
  }

  /**
   * Empties the set. A table grown by one big search goes back to its first
   * size, so the many small searches after it don't each zero megabytes.
   */
  clear(): void {
    if (this.size === 0) return;
    if (this.lo.length > this.initial) {
      this.lo = new Uint32Array(this.initial);
      this.hi = new Uint32Array(this.initial);
      this.mask = this.initial - 1;
    } else {
      this.lo.fill(0);
      this.hi.fill(0);
    }
    this.size = 0;
  }

  private slot(lo: number, hi: number): number {
    return (lo ^ Math.imul(hi, 0x27d4eb2d)) & this.mask;
  }

  private insert(lo: number, hi: number): boolean {
    for (let i = this.slot(lo, hi); ; i = (i + 1) & this.mask) {
      const h = this.hi[i]!;
      if (h === 0) {
        this.lo[i] = lo;
        this.hi[i] = hi;
        return true;
      }
      if (h === hi && this.lo[i] === lo) return false;
    }
  }

  private grow(): void {
    const { lo, hi } = this;
    const n = lo.length * 2;
    this.lo = new Uint32Array(n);
    this.hi = new Uint32Array(n);
    this.mask = n - 1;
    for (let i = 0; i < lo.length; i++) if (hi[i] !== 0) this.insert(lo[i]!, hi[i]!);
  }
}
