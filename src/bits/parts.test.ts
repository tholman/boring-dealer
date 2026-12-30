// The search's parts, each against a plain version of itself.
import { describe, expect, it } from 'vitest';
import { Buckets } from '../search/buckets.ts';
import { KeySet } from '../search/keys.ts';
import { EMPTY, KEY_WORDS, Piles, columnsKey } from './piles.ts';
import { COUNTS, EVEN, LEFT, ODD, short, shortGroup, noStart } from './ranks.ts';
import * as plain from '../math/bounds.ts';
import { BitSearch } from '../search/bit-search.ts';
import { mulberry32 } from '../cards/rng.ts';
import { freecell } from '../games/freecell/rules.ts';

describe('KeySet', () => {
  it.each([1, 3, 5, 8])('keeps each key of %i words once, through growing and clearing', (width) => {
    const rng = mulberry32(width);
    const set = new KeySet(width);
    for (const n of [50, 30_000, 200]) {
      set.clear();
      const slow = new Set<string>();
      let wrong = 0;
      for (let k = 0; k < n; k++) {
        // Few values, so keys repeat, and differ in one word alone.
        const key = Array.from({ length: width }, () => Math.floor(rng() * (width === 1 ? n : 12)) - 3);
        set.keys.set(key, set.next);
        if (set.add() === slow.has(key.join())) wrong++;
        slow.add(key.join());
      }
      expect([wrong, set.size]).toEqual([0, slow.size]);
    }
  });
});

describe('Buckets', () => {
  it.each([false, true])('pops the lowest score as a sorted list would, newest first: %s', (newest) => {
    const rng = mulberry32(4);
    const queue = new Buckets(newest);
    for (let round = 0; round < 40; round++) {
      queue.clear();
      const slow: [number, number][] = [];
      const spread = [3, 60, 2000][round % 3]!;
      const middle = Math.floor(rng() * 4000) - 2000;
      const got: number[] = [];
      const want: number[] = [];
      for (let node = 0; node < 1500 || slow.length > 0; node++) {
        if (node < 1500) {
          const score = middle + Math.floor((rng() - 0.5) * spread);
          queue.push(score, node);
          slow.push([score, node]);
        }
        if (node >= 1500 || rng() < 0.4) {
          slow.sort((a, b) => a[0] - b[0] || (newest ? b[1] - a[1] : a[1] - b[1]));
          want.push(slow.shift()![1]);
          got.push(queue.pop());
        }
      }
      expect(queue.length).toBe(0);
      expect(got).toEqual(want);
    }
  });
});

describe('Piles', () => {
  it('numbers each different pile once, counting up, through growing and clearing', () => {
    const rng = mulberry32(5);
    const piles = new Piles();
    for (const n of [100, 20_000, 100]) {
      piles.clear();
      const slow = new Map<string, number>();
      let wrong = 0;
      for (let k = 0; k < n; k++) {
        const under = rng() < 0.3 ? EMPTY : Math.floor(rng() * piles.size);
        const code = Math.floor(rng() * 1024);
        const want = slow.get(`${under},${code}`) ?? slow.size + 1;
        slow.set(`${under},${code}`, want);
        const id = piles.find(under, code);
        if (id !== want || piles.under[id] !== under || piles.code[id] !== code) wrong++;
      }
      expect([wrong, piles.size]).toEqual([0, slow.size + 1]);
    }
  });
});

describe('columnsKey', () => {
  /** The ten columns, sorted, and `rest`, read back out of a key. */
  function read(key: Int32Array): number[] {
    const low = (i: number) => key[i]! & 0x3fffff;
    const high = (i: number) => key[i]! >>> 22;
    const last = high(6);
    const wide = (a: number, b: number, shift: number) => high(a) | (high(b) << 10) | (((last >>> shift) & 3) << 20);
    return [low(0), low(1), low(2), wide(0, 1, 0), wide(2, 3, 2), low(3), low(4), wide(4, 5, 4), low(5), low(6), last >>> 6];
  }

  it('sorts: every one of the 1,024 lists of zeros and ones comes out in order', () => {
    // A sorting network that sorts those sorts everything (the 0-1 principle).
    const out = new Int32Array(KEY_WORDS);
    for (let x = 0; x < 1024; x++) {
      const list = Array.from({ length: 10 }, (_, i) => (x >> i) & 1);
      columnsKey(Int32Array.from(list), 0, 0, out, 0);
      expect(read(out)).toEqual([...[...list].sort(), 0]);
    }
  });

  it('is exact: the ten numbers and the rest can be read back', () => {
    const rng = mulberry32(6);
    const out = new Int32Array(KEY_WORDS + 2).fill(-5);
    for (let k = 0; k < 3000; k++) {
      const list = Array.from({ length: 10 }, () => Math.floor(rng() * (k & 1 ? 2 ** 22 : 9)));
      const rest = Math.floor(rng() * 16);
      columnsKey(Int32Array.from([0, ...list]), 1, rest, out, 1);
      expect(read(out.subarray(1))).toEqual([...list.sort((a, b) => a - b), rest]);
      expect([out[0], out[KEY_WORDS + 1]]).toEqual([-5, -5]);
    }
  });
});

describe('ranks', () => {
  it('counts each rank apart, four bits a rank', () => {
    let odd = 0;
    let even = 0;
    for (let r = 1; r <= 13; r++) {
      odd += ODD[r]! * ((r % 4) + 1);
      even += EVEN[r]! * ((r % 4) + 1) + (1 << LEFT);
    }
    for (let r = 1; r <= 13; r++) expect(((r & 1 ? odd >>> (2 * (r - 1)) : even >>> (2 * (r - 2))) & 15)).toBe((r % 4) + 1);
    expect([even >>> LEFT, (even & COUNTS) >>> LEFT]).toEqual([13, 0]);
  });

  it('short: some rank needs more than it has, in every place, whatever the neighbours hold', () => {
    const rng = mulberry32(7);
    for (let k = 0; k < 40_000; k++) {
      let supply = 0;
      let need = 0;
      let want = false;
      const nearly = rng() < 0.5; // mostly enough, so both answers turn up
      for (let i = 0; i < 7; i++) {
        const s = Math.floor(rng() * 9);
        const n = Math.floor(rng() * ((nearly ? Math.min(s, 5) : 5) + 1));
        supply += s * 16 ** i;
        need += n * 16 ** i;
        if (n > s) want = true;
      }
      if (short(supply | 0, need | 0) !== want) expect.fail(`supply ${supply.toString(16)} need ${need.toString(16)}: not ${want}`);
    }
  });

  it('shortGroup and noStart say what the plain ones say (math/bounds)', () => {
    const rng = mulberry32(11);
    const seen = [0, 0, 0];
    for (let k = 0; k < 40_000; k++) {
      const table = new Uint8Array(15);
      const stock = new Uint8Array(15);
      const cards = 1 + Math.floor(rng() * 24);
      for (let i = 0; i < cards; i++) {
        const r = 1 + Math.floor(rng() * 13);
        if (table[r]! + stock[r]! < 3) (rng() < 0.75 ? table : stock)[r]!++;
      }
      const top = 1 + Math.floor(rng() * 13);
      const words = (n: Uint8Array) => [ODD, EVEN].map((w) => n.reduce((sum, x, r) => sum + x * w[r]!, 0)) as [number, number];
      const [odd, even] = words(table);
      const [so, se] = words(stock);
      const [freeOdd, freeEven] = [so + ODD[top]!, se + EVEN[top]!];
      const short = shortGroup(odd, even + freeEven, 0) || shortGroup(even, (odd + freeOdd) >>> 4, (odd + freeOdd) & 15);
      const lost = noStart(odd, even, freeOdd, freeEven);
      if (short !== plain.unmatched(table, stock, top) || lost !== plain.unstarted(table, stock, top)) expect.fail(`${table} / ${stock} / ${top}: ${short} ${lost}`);
      seen[short ? 1 : lost ? 2 : 0]!++;
    }
    expect(Math.min(...seen)).toBeGreaterThan(20);
  });
});

describe('swapping parts', () => {
  it('a search with other parts gives the same answers', () => {
    const game = freecell();
    const width = game.bits!.keyWords;
    /** The seen set as text keys, and the queue as a plain list. */
    const seen = {
      keys: new Int32Array(width),
      next: 0,
      set: new Set<string>(),
      add() {
        const k = this.keys.join();
        return this.set.has(k) ? false : (this.set.add(k), true);
      },
      find() {
        return [...this.set].indexOf(this.keys.join());
      },
      clear() {
        this.set.clear();
      },
    };
    const queue = {
      list: [] as [number, number][],
      get length() {
        return this.list.length;
      },
      push(score: number, node: number) {
        this.list.push([score, node]);
      },
      pop() {
        let at = 0;
        this.list.forEach(([s, n], i) => {
          const [bs, bn] = this.list[at]!;
          if (s < bs || (s === bs && n > bn)) at = i; // newest first, as FreeCell asks
        });
        return this.list.splice(at, 1)[0]![1];
      },
      clear() {
        this.list = [];
      },
    };
    const { weights } = game;
    const usual = new BitSearch(game.bits!, game.maxMoves, { weights });
    const other = new BitSearch(game.bits!, game.maxMoves, { weights, seen, queue });
    for (let seed = 1; seed <= 12; seed++) {
      const run = (s: typeof usual) => {
        const state = game.load(game.deal(seed));
        const outcome = s.run(state, 1500, 'best-first');
        return [outcome, s.states, Array.from(s.path.subarray(0, s.length))];
      };
      expect(run(other)).toEqual(run(usual));
    }
  });
});
