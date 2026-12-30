// 64-bit position keys as two independent 32-bit lanes. Two different
// positions share a key with odds around 1 in 2^63 per pair: across a
// 10M-position search, about 1 in 10^5 searches would see one at all.

/** Where a game writes a position's key. `hi` must not be 0 (SeenSet uses 0 for empty). */
export interface Hash64 {
  lo: number;
  hi: number;
}

/** The Hasher's lane seeds (math/columns inlines it). */
export const SEED_A = 0x811c9dc5;
export const SEED_B = 0x9747b28c;

/**
 * Streaming hasher: `begin()`, `add()` each value, then `end()` into a Hash64.
 * One instance per game is enough; it holds no state between keys.
 */
export class Hasher {
  private a = SEED_A;
  private b = SEED_B;

  begin(seed = 0): this {
    this.a = SEED_A ^ seed;
    this.b = SEED_B ^ Math.imul(seed, 0x9e3779b1);
    return this;
  }

  add(x: number): this {
    this.a = Math.imul(this.a ^ x, 0x01000193);
    const b = Math.imul(this.b ^ x, 0x5bd1e995);
    this.b = b ^ (b >>> 15);
    return this;
  }

  /** Adds `arr[from..to)`. */
  addRange(arr: ArrayLike<number>, from: number, to: number): this {
    let a = this.a;
    let b = this.b;
    for (let i = from; i < to; i++) {
      const x = arr[i]!;
      a = Math.imul(a ^ x, 0x01000193);
      b = Math.imul(b ^ x, 0x5bd1e995);
      b ^= b >>> 15;
    }
    this.a = a;
    this.b = b;
    return this;
  }

  /** Finishes into `out`, avalanched. */
  end(out: Hash64): Hash64 {
    out.lo = fmix(this.a);
    out.hi = fmix(this.b ^ 0x27d4eb2d) | 1;
    return out;
  }
}

/** murmur3's finaliser: every input bit flips about half the output bits. */
export function fmix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Order-free combination: add part keys with this to hash a set of piles that
 * are interchangeable (FreeCell's columns, its cells), with no sorting.
 */
export function addInto(acc: Hash64, part: Hash64): void {
  acc.lo = (acc.lo + part.lo) >>> 0;
  acc.hi = (acc.hi + Math.imul(part.hi, 0x2545f491)) >>> 0;
}

/** Adds one card to an order-free sum: a set of cards whose places don't matter (FreeCell's cells). */
export function addCard(acc: Hash64, card: number): void {
  acc.lo = (acc.lo + fmix(card + 0x51ed27)) >>> 0;
  acc.hi = (acc.hi + fmix(card ^ 0x3c6ef372)) >>> 0;
}

/** Finishes an order-free sum as a key: both lanes avalanched, `hi` never 0. */
export function finish(acc: Hash64, out: Hash64): void {
  out.lo = fmix(acc.lo);
  out.hi = fmix(acc.hi ^ acc.lo) | 1;
}
