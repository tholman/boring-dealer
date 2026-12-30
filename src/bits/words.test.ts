import { describe, expect, it } from 'vitest';
import { getByte, highBit, insert, lowBit, popcount, setByte } from './words.ts';
import { mulberry32 } from '../cards/rng.ts';

const rng = mulberry32(1);
const word = () => (rng() * 2 ** 32) | 0;
/** Every single bit, the edges, and dense and sparse random words. */
const WORDS = [0, -1, 1 << 31, ...Array.from({ length: 32 }, (_, i) => 1 << i), ...Array.from({ length: 2000 }, (_, i) => (i & 1 ? word() : word() & word() & word()))];
const places = (x: number) => Array.from({ length: 32 }, (_, i) => i).filter((i) => (x >>> i) & 1);

describe('words', () => {
  it('popcount counts the bits set', () => {
    for (const x of WORDS) expect(popcount(x)).toBe(places(x).length);
  });

  it('lowBit and highBit find the ends', () => {
    for (const x of WORDS) if (x !== 0) expect([lowBit(x), highBit(x)]).toEqual([places(x)[0], places(x).at(-1)]);
    expect(highBit(0)).toBe(-1);
  });

  it('getByte and setByte act as a byte array, and touch nothing else', () => {
    const p = Int32Array.from({ length: 5 }, word);
    const bytes = new Uint8Array(p.slice().buffer); // little-endian, as every JS runtime is in practice
    for (let k = 0; k < 2000; k++) {
      const w = 1 + Math.floor(rng() * 2);
      const i = Math.floor(rng() * 8);
      const x = Math.floor(rng() * 256);
      setByte(p, w, i, x);
      bytes[w * 4 + i] = x;
      expect(getByte(p, w, i)).toBe(x);
      expect(new Uint8Array(p.buffer)).toEqual(bytes);
    }
  });

  it('insert keeps a list sorted, inside its own range', () => {
    for (let t = 0; t < 200; t++) {
      const out = new Int32Array(24).fill(-7);
      const put: number[] = [];
      for (let n = 0; n < 20; n++) {
        const x = Math.floor(rng() * 40) - 20;
        insert(out, 2, 2 + n, x);
        put.push(x);
        expect(Array.from(out)).toEqual([-7, -7, ...[...put].sort((a, b) => a - b), ...Array(21 - n).fill(-7)]);
      }
    }
  });
});
