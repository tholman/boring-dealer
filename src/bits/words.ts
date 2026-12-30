// Bit work on 32-bit integers, and bytes packed four to a word.

/** Bits set. */
export function popcount(x: number): number {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

/** Index of the lowest set bit. x must not be 0. To visit every bit: `for (; x !== 0; x &= x - 1) lowBit(x)`. */
export const lowBit = (x: number): number => 31 - Math.clz32(x & -x);

/** Index of the highest set bit, -1 for 0. */
export const highBit = (x: number): number => 31 - Math.clz32(x);

/** Byte `i` of the words from p[w]: column tops, cells. */
export const getByte = (p: Int32Array, w: number, i: number): number => (p[w + (i >> 2)]! >>> ((i & 3) << 3)) & 255;

export function setByte(p: Int32Array, w: number, i: number, x: number): void {
  const at = w + (i >> 2);
  const shift = (i & 3) << 3;
  p[at] = (p[at]! & ~(255 << shift)) | (x << shift);
}

/** Puts x in its place among the sorted out[at .. end), after any equal to it. For short lists. */
export function insert(out: Int32Array, at: number, end: number, x: number): void {
  let j = end;
  while (j > at && out[j - 1]! > x) {
    out[j] = out[j - 1]!;
    j--;
  }
  out[j] = x;
}
