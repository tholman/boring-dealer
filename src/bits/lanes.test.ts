import { describe, expect, it } from 'vitest';
import { LANE, NONE, parentOf, parentsAmong, rankOfLane, sitsOn } from './lanes.ts';
import { RANK, RED } from '../cards/cards.ts';
import { fitsAlternate } from '../math/build.ts';

const CARDS = Array.from({ length: 52 }, (_, c) => c);

describe('lanes', () => {
  it('gives every card its own bit, black and red apart, and keeps its rank', () => {
    expect(new Set(LANE).size).toBe(52);
    for (const c of CARDS) {
      expect(LANE[c]! >> 5).toBe(RED[c]);
      expect(LANE[c]! & 31).toBeLessThan(26);
      expect(rankOfLane(LANE[c]!)).toBe(RANK[c]);
      expect(LANE[c]).not.toBe(NONE);
    }
  });

  it('sitsOn is building down in alternating colours, for all 2,704 pairs', () => {
    for (const a of CARDS) {
      for (const b of CARDS) expect(sitsOn(LANE[a]!, LANE[b]!), `${a} on ${b}`).toBe(fitsAlternate(a, b));
      expect(sitsOn(LANE[a]!, NONE)).toBe(false);
    }
  });

  it('parentOf is the lower of the two cards that hold one', () => {
    for (const a of CARDS) {
      if (RANK[a] === 13) continue;
      const hosts = CARDS.filter((b) => fitsAlternate(a, b)).map((b) => LANE[b]!);
      expect(hosts.sort((x, y) => x - y)).toEqual([parentOf(LANE[a]!), parentOf(LANE[a]!) + 1]);
    }
  });

  it('parentsAmong finds exactly the parents present', () => {
    for (const a of CARDS) {
      for (const b of CARDS) {
        const id = LANE[b]!;
        const found = parentsAmong(LANE[a]!, id < 32 ? 1 << id : 0, id < 32 ? 0 : 1 << id);
        expect(found, `${a} on ${b}`).toBe(fitsAlternate(a, b) ? 1 << (id & 1) : 0);
      }
    }
  });
});
