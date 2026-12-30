// The set of positions seen, by exact key: open addressing on a 32-bit hash,
// with every key kept whole and compared, so two positions never pass for one.

const FIRST = 1 << 12;

/** One odd multiplier per word of a key, so the words can be mixed side by side. */
const ODDS = Int32Array.of(0x9e3779b1, 0x5bd1e995, 0xc2b2ae35, 0x27d4eb2f, 0x165667b1, 0x2545f491, 0x85ebca77, 0x1b873593);

export class KeySet {
  private slots = new Int32Array(FIRST); // key number + 1, 0 when empty
  private hashes = new Int32Array(FIRST);
  private mask = FIRST - 1;
  /** Keys back to back. A caller writes a candidate at `next`, then calls add(). */
  keys: Int32Array;
  size = 0;
  next = 0;

  private readonly width: number;
  private slot = 0; // where find() ended, and what it looked for
  private hash = 0;

  /** Keys of up to 8 words. */
  constructor(width: number) {
    if (width > ODDS.length) throw new Error(`boring-dealer: a key has at most ${ODDS.length} words`);
    this.width = width;
    this.keys = new Int32Array(width * (FIRST / 2 + 2));
  }

  clear(): void {
    if (this.size === 0) return;
    // Keep a grown table for the next solve, up to 2 MB: growing it again costs more than clearing it.
    if (this.slots.length > 1 << 18) {
      this.slots = new Int32Array(FIRST);
      this.hashes = new Int32Array(FIRST);
      this.mask = FIRST - 1;
    } else this.slots.fill(0);
    this.size = this.next = 0;
  }

  /** Keeps the key written at `next`; false, dropping it, if it was already there. */
  add(): boolean {
    if (this.find() >= 0) return false;
    this.slots[this.slot] = ++this.size;
    this.hashes[this.slot] = this.hash;
    this.next += this.width;
    if (this.size * 2 > this.mask) this.grow();
    return true;
  }

  /** The number of the key written at `next`, counted from 0 in the order they were kept, or -1. */
  find(): number {
    const { keys, slots, hashes, mask, width, next } = this;
    let h = 0;
    for (let i = 0; i < width; i++) {
      const x = keys[next + i]!;
      h = (h + Math.imul(x ^ (x >>> 15), ODDS[i]!)) | 0; // no word waits for the one before
    }
    h ^= h >>> 15;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    let s = h & mask;
    for (let x = slots[s]!; x !== 0; x = slots[s]!) {
      if (hashes[s] === h) {
        const o = (x - 1) * width;
        let i = 0;
        while (i < width && keys[o + i] === keys[next + i]) i++;
        if (i === width) return x - 1;
      }
      s = (s + 1) & mask;
    }
    this.slot = s;
    this.hash = h;
    return -1;
  }

  private grow(): void {
    const { slots, hashes } = this;
    const n = slots.length * 2;
    this.slots = new Int32Array(n);
    this.hashes = new Int32Array(n);
    this.mask = n - 1;
    for (let i = 0; i < slots.length; i++) {
      if (slots[i] === 0) continue;
      let s = hashes[i]! & this.mask;
      while (this.slots[s] !== 0) s = (s + 1) & this.mask;
      this.slots[s] = slots[i]!;
      this.hashes[s] = hashes[i]!;
    }
    const need = this.width * (n / 2 + 2);
    if (need > this.keys.length) {
      const keys = new Int32Array(need);
      keys.set(this.keys);
      this.keys = keys;
    }
  }
}
