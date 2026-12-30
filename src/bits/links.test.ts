import { describe, expect, it } from 'vitest';
import { LANE, NONE, parentOf } from './lanes.ts';
import { link, linkOf, setTop, unlink } from './links.ts';
import { getByte } from './words.ts';
import { mulberry32 } from '../cards/rng.ts';

describe('links', () => {
  it('link, linkOf and unlink act as a map from card to parent', () => {
    const rng = mulberry32(2);
    const p = new Int32Array(8).fill(-1); // words either side must stay as they are
    p.fill(0, 2, 6);
    const slow = new Map<number, number>();
    const low = Array.from(LANE).filter((id) => (id & 31) < 24); // kings sit on nothing
    for (let k = 0; k < 5000; k++) {
      const id = low[Math.floor(rng() * low.length)]!;
      if (rng() < 0.5) {
        expect(unlink(p, 2, id)).toBe(slow.get(id) ?? NONE);
        slow.delete(id);
      } else if (!slow.has(id)) {
        const on = parentOf(id) | (rng() < 0.5 ? 1 : 0);
        link(p, 2, id, on);
        slow.set(id, on);
      }
      const other = low[Math.floor(rng() * low.length)]!;
      expect(linkOf(p, 2, other)).toBe(slow.get(other) ?? NONE);
    }
    for (const id of low) unlink(p, 2, id);
    expect(Array.from(p)).toEqual([-1, -1, 0, 0, 0, 0, -1, -1]);
  });

  it('setTop keeps the bytes and the lanes of tops in step', () => {
    const rng = mulberry32(3);
    const p = new Int32Array(4);
    p[0] = p[1] = 0x3f3f3f3f;
    const tops: number[] = Array(8).fill(NONE);
    for (let k = 0; k < 3000; k++) {
      const c = Math.floor(rng() * 8);
      const free = [NONE, ...LANE].filter((id) => id === NONE || !tops.includes(id));
      const id = free[Math.floor(rng() * free.length)]!;
      setTop(p, 0, 2, c, id);
      tops[c] = id;
      const lane = (colour: number) => tops.reduce((x, t) => (t !== NONE && t >> 5 === colour ? x | (1 << t) : x), 0);
      expect([getByte(p, 0, c), p[2], p[3]]).toEqual([id, lane(0), lane(1)]);
    }
  });
});
