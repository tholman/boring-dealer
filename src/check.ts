// Bad numbers fail loudly: a budget of NaN would otherwise mean "no limit".

export function whole(name: string, n: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`boring-dealer: ${name} must be a whole number from ${min} to ${max}, got ${n}`);
  return n;
}

/** Names a deal: any text ('hello', '2027-01-01'), or a whole number from 0 to 2^32 - 1. */
export type Seed = string | number;

/** The 32-bit number a seed stands for: a number is itself, text is hashed (FNV-1a over its UTF-16 units, then stirred). */
export function seedOf(seed: Seed): number {
  if (typeof seed !== 'string') return whole('a seed', seed, 0, 0xffffffff);
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
