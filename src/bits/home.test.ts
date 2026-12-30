import { describe, expect, it } from 'vitest';
import { ALL_HOME, fitsHome, homeShift, homeTotal, isHome, nextBlack, nextRed, packHome, safeHome } from './home.ts';
import { LANE } from './lanes.ts';
import { SuitFoundations } from '../math/home.ts';
import { RANK, SUIT } from '../cards/cards.ts';

describe('home', () => {
  it('answers as SuitFoundations does, for every card on all 38,416 foundations', () => {
    const slow = new SuitFoundations();
    const wrong: string[] = [];
    for (let k = 0; k < 14 ** 4; k++) {
      const count = [k % 14, ((k / 14) | 0) % 14, ((k / 196) | 0) % 14, (k / 2744) | 0];
      slow.count.set(count);
      const home = packHome(count);
      let black = 0;
      let red = 0;
      for (let c = 0; c < 52; c++) {
        const id = LANE[c]!;
        const next = slow.fits(c);
        if (next && id < 32) black |= 1 << id;
        if (next && id >= 32) red |= 1 << id;
        if (fitsHome(home, id) !== next || safeHome(home, id) !== slow.safe(c) || isHome(home, id) !== count[SUIT[c]!]! >= RANK[c]!) wrong.push(`${count} card ${c}`);
      }
      const LANE_BITS = 0x3ffffff; // a whole suit's next is past them
      if ((nextBlack(home) & LANE_BITS) !== black || (nextRed(home) & LANE_BITS) !== red) wrong.push(`${count} next`);
      if (homeTotal(home) !== count[0]! + count[1]! + count[2]! + count[3]!) wrong.push(`${count} total`);
    }
    expect(wrong).toEqual([]);
  });

  it('a card sent home adds one to its own suit', () => {
    for (let c = 0; c < 52; c++) {
      const count = [0, 0, 0, 0];
      count[SUIT[c]!] = 1;
      expect(1 << homeShift(LANE[c]!)).toBe(packHome(count));
    }
    expect(packHome([13, 13, 13, 13])).toBe(ALL_HOME);
  });
});
