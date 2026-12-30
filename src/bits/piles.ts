// Columns as numbers, for the two-deck games: each different column a search
// meets is stored once, so identical cards merge by themselves, and a position
// is ten small numbers whose sorted list is an exact key.

/** The empty pile: every dictionary's first entry. */
export const EMPTY = 0;

export const FIRST = 1 << 12;
/** Most piles in a dictionary: a number is 22 bits. Spider meets about 1,500 columns in 200,000 positions. */
const MOST = 1 << 22;
/** Words in a key from columnsKey(). */
export const KEY_WORDS = 7;

/** Longer typed arrays keep what was in the old one. */
export function longer(a: Int32Array, n: number): Int32Array<ArrayBuffer> {
  const next = new Int32Array(n);
  next.set(a);
  return next;
}

/**
 * A dictionary of piles. A pile is the pile it lies on and a code for what is
 * on top; the same two always give the same number, counting up from EMPTY.
 */
export class Piles {
  under = new Int32Array(FIRST);
  code = new Int32Array(FIRST);
  size = 1;
  private slots = new Int32Array(FIRST * 2); // pile number, 0 when free
  private mask = FIRST * 2 - 1;

  clear(): void {
    if (this.slots.length > 1 << 16) {
      this.slots = new Int32Array(FIRST * 2);
      this.mask = FIRST * 2 - 1;
      this.under = new Int32Array(FIRST);
      this.code = new Int32Array(FIRST);
    } else this.slots.fill(0);
    this.size = 1;
  }

  /** The number of the pile `code` on `under`. A new pile gets the next one: `size` before the call. */
  find(under: number, code: number): number {
    const { slots, mask } = this;
    let s = this.slot(under, code) & mask;
    for (let x = slots[s]!; x !== 0; x = slots[s]!) {
      if (this.under[x] === under && this.code[x] === code) return x;
      s = (s + 1) & mask;
    }
    const id = this.size++;
    slots[s] = id;
    if (id === this.under.length) {
      if (id === MOST) throw new Error('boring-dealer: too many different columns to pack');
      this.under = longer(this.under, id * 2);
      this.code = longer(this.code, id * 2);
    }
    this.under[id] = under;
    this.code[id] = code;
    if (this.size * 2 > mask) this.grow();
    return id;
  }

  private slot(under: number, code: number): number {
    const h = Math.imul(under ^ (code << 20), 0x5bd1e995) ^ Math.imul(code, 0x9e3779b1);
    return h ^ (h >>> 15);
  }

  private grow(): void {
    const n = this.slots.length * 2;
    this.slots = new Int32Array(n);
    this.mask = n - 1;
    for (let x = 1; x < this.size; x++) {
      let s = this.slot(this.under[x]!, this.code[x]!) & this.mask;
      while (this.slots[s] !== 0) s = (s + 1) & this.mask;
      this.slots[s] = x;
    }
  }
}

/**
 * Writes ten columns and `rest`, below 16, as a key of KEY_WORDS words: the
 * columns at p[q..] lowest number first, 22 bits each. A sorting network does
 * the ordering: the same 29 compare-and-swaps whatever comes in, and no branch
 * to guess wrong. m is y - x when that is negative, else 0.
 */
export function columnsKey(p: Int32Array, q: number, rest: number, out: Int32Array, at: number): void {
  let a = p[q]!;
  let b = p[q + 1]!;
  let c = p[q + 2]!;
  let d = p[q + 3]!;
  let e = p[q + 4]!;
  let f = p[q + 5]!;
  let g = p[q + 6]!;
  let h = p[q + 7]!;
  let i = p[q + 8]!;
  let j = p[q + 9]!;
  let m = 0;
  m = i - a; m &= m >> 31; a += m; i -= m; m = j - b; m &= m >> 31; b += m; j -= m;
  m = h - c; m &= m >> 31; c += m; h -= m; m = f - d; m &= m >> 31; d += m; f -= m;
  m = g - e; m &= m >> 31; e += m; g -= m; m = c - a; m &= m >> 31; a += m; c -= m;
  m = e - b; m &= m >> 31; b += m; e -= m; m = i - f; m &= m >> 31; f += m; i -= m;
  m = j - h; m &= m >> 31; h += m; j -= m; m = d - a; m &= m >> 31; a += m; d -= m;
  m = e - c; m &= m >> 31; c += m; e -= m; m = h - f; m &= m >> 31; f += m; h -= m;
  m = j - g; m &= m >> 31; g += m; j -= m; m = b - a; m &= m >> 31; a += m; b -= m;
  m = g - d; m &= m >> 31; d += m; g -= m; m = j - i; m &= m >> 31; i += m; j -= m;
  m = f - b; m &= m >> 31; b += m; f -= m; m = d - c; m &= m >> 31; c += m; d -= m;
  m = i - e; m &= m >> 31; e += m; i -= m; m = h - g; m &= m >> 31; g += m; h -= m;
  m = c - b; m &= m >> 31; b += m; c -= m; m = f - d; m &= m >> 31; d += m; f -= m;
  m = g - e; m &= m >> 31; e += m; g -= m; m = i - h; m &= m >> 31; h += m; i -= m;
  m = d - c; m &= m >> 31; c += m; d -= m; m = f - e; m &= m >> 31; e += m; f -= m;
  m = h - g; m &= m >> 31; g += m; h -= m; m = e - d; m &= m >> 31; d += m; e -= m;
  m = g - f; m &= m >> 31; f += m; g -= m;
  // d, e and h fill the ten bits left over beside the other seven, two bits of each in the last word.
  out[at] = a | (d << 22);
  out[at + 1] = b | ((d >> 10) << 22);
  out[at + 2] = c | (e << 22);
  out[at + 3] = f | ((e >> 10) << 22);
  out[at + 4] = g | (h << 22);
  out[at + 5] = i | ((h >> 10) << 22);
  out[at + 6] = j | ((d >> 20) << 22) | ((e >> 20) << 24) | ((h >> 20) << 26) | (rest << 28);
}
