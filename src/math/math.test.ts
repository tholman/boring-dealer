import { describe, expect, it } from 'vitest';
import { RANK, RED, SUIT, formatCard } from '../cards/cards.ts';
import { mulberry32, shuffle } from '../cards/rng.ts';
import { starved, unmatched, unstarted } from './bounds.ts';
import { capacity, fitsAlternate, fitsSuit, neighbours } from './build.ts';
import { Columns } from './columns.ts';
import { Hasher, addCard, addInto, finish, type Hash64 } from './hash.ts';
import { SuitFoundations, bareInSuit } from './home.ts';
import { MoveList } from './order.ts';
import { SeenSet } from '../search/seen.ts';

const CARDS = Array.from({ length: 52 }, (_, c) => c);
const up = (cards: number[], down = 0) => ({ cards, up: cards.map((_, i) => i >= down) });

describe('build', () => {
  it('fitsAlternate and fitsSuit are the rules, for all 2,704 pairs', () => {
    for (const a of CARDS) {
      for (const b of CARDS) {
        const below = RANK[a]! + 1 === RANK[b];
        expect(fitsAlternate(a, b)).toBe(below && RED[a] !== RED[b]);
        expect(fitsSuit(a, b)).toBe(below && SUIT[a] === SUIT[b]);
      }
    }
  });

  it('capacity: what single moves can carry', () => {
    expect([capacity(0, 0), capacity(4, 0), capacity(0, 1), capacity(2, 1), capacity(3, 2)]).toEqual([1, 5, 2, 6, 16]);
  });

  it('neighbours are one rank away, both ways round', () => {
    for (const wrap of [false, true]) {
      const n = neighbours(wrap);
      for (let a = 1; a <= 13; a++) {
        for (let b = 1; b <= 13; b++) expect((n[a]! >> b) & 1).toBe(+(Math.abs(a - b) === 1 || (wrap && Math.abs(a - b) === 12)));
      }
    }
  });
});

/** Can the table be cleared, given every card of the stock at hand at any time? Tried in full. */
function clears(table: Uint8Array, stock: Uint8Array, top: number, near: Int32Array): boolean {
  if (table.every((n) => n === 0)) return true;
  for (let r = 1; r <= 13; r++) {
    for (const [from, ok] of [[table, (near[top]! >> r) & 1], [stock, 1]] as const) {
      if (from[r] === 0 || !ok) continue;
      from[r]!--;
      const won = clears(table, stock, r, near);
      from[r]!++;
      if (won) return true;
    }
  }
  return false;
}

describe('starved', () => {
  it('never calls a position lost that can be won', () => {
    const rng = mulberry32(8);
    let lost = 0;
    for (let t = 0; t < 1500; t++) {
      const wrap = t % 2 === 0;
      const table = new Uint8Array(14);
      const stock = new Uint8Array(14);
      const low = 1 + Math.floor(rng() * 13);
      const near = () => ((low - 1 + Math.floor(rng() * 4)) % 13) + 1;
      for (let i = 0; i < 4; i++) table[near()]!++;
      for (let i = 0; i < 2; i++) stock[near()]!++;
      const top = near();
      if (!starved(table, stock, top, wrap)) continue;
      lost++;
      expect(clears(table, stock, top, neighbours(wrap)), `${table} / ${stock} / ${top} ${wrap}`).toBe(false);
    }
    expect(lost).toBeGreaterThan(100);
  });
});

describe('unmatched and unstarted', () => {
  /** Has every tableau card a card of its own, a rank away? Tried in full: `left` is the cards nobody has yet. */
  function matches(cards: number[], left: number[]): boolean {
    const [r, ...rest] = cards;
    if (r === undefined) return true;
    for (const q of [r - 1, r + 1]) {
      if (!left[q]) continue;
      left[q]--;
      const ok = matches(rest, left);
      left[q]++;
      if (ok) return true;
    }
    return false;
  }

  it('say what trying every way says', () => {
    const rng = mulberry32(9);
    const near = neighbours(false);
    let groups = 0; // positions only a group of ranks gives away
    let starts = 0; // and only the start does
    for (let t = 0; t < 6000; t++) {
      const table = new Uint8Array(15);
      const stock = new Uint8Array(15);
      const low = 1 + Math.floor(rng() * 9);
      const some = () => low + Math.floor(rng() * 5);
      for (let i = 0; i < 6; i++) table[some()]!++;
      for (let i = 0; i < 2; i++) stock[some()]!++;
      const top = some();
      const cards = Array.from(table).flatMap((n, r) => Array<number>(n).fill(r));
      const left = Array.from(table, (n, r) => n + stock[r]! + +(r === top));
      left[0] = left[14] = 0;
      const short = unmatched(table, stock, top);
      expect(short, `${table} / ${stock} / ${top}`).toBe(!matches(cards, left));
      const alone = starved(table, stock, top, false);
      if (alone) expect(short).toBe(true);
      if (short && !alone) groups++;
      const lost = unstarted(table, stock, top);
      if (lost && !short) starts++;
      if (short || lost) expect(clears(table, stock, top, near), `${table} / ${stock} / ${top}`).toBe(false);
    }
    expect(groups).toBeGreaterThan(50);
    expect(starts).toBeGreaterThan(20);
  });

  it('one 3 is enough for a 2, and for a 4, not for both', () => {
    const count = (...ranks: number[]) => ranks.reduce((n, r) => (n[r]!++, n), new Uint8Array(15));
    expect(unmatched(count(2, 4), count(3), 9)).toBe(true);
    expect(starved(count(2, 4), count(3), 9, false)).toBe(false);
    expect(unmatched(count(2, 4), count(3, 5), 9)).toBe(false);
    expect(unmatched(count(5, 6), count(1), 9)).toBe(false); // each can follow the other
    expect(unstarted(count(5, 6), count(1), 9)).toBe(true); // but nothing starts them
    expect(unstarted(count(5, 6), count(7), 9)).toBe(false);
  });
});

describe('SuitFoundations', () => {
  it('puts, takes and tops', () => {
    const home = new SuitFoundations();
    home.load([up([0, 1]), up([]), up([26]), up([])]);
    expect([home.total, home.top(0), home.fits(2), home.fits(1), home.fits(13)]).toEqual([3, 1, true, false, true]);
    home.put(2);
    expect([home.total, home.top(0)]).toEqual([4, 2]);
    home.take(2);
    expect([home.total, home.top(0)]).toEqual([3, 1]);
    expect(() => new SuitFoundations().load([up([1]), up([]), up([]), up([])])).toThrow('out of order');
  });

  it('bare: nothing left to land on it; safe: bare, and its partner suit is nearly there', () => {
    const home = new SuitFoundations();
    const rng = mulberry32(9);
    for (let t = 0; t < 2000; t++) {
      home.count.set([0, 0, 0, 0].map(() => Math.floor(rng() * 14)));
      const isHome = (c: number) => home.count[SUIT[c]!]! >= RANK[c]!;
      for (const c of CARDS) {
        const bare = CARDS.every((x) => !fitsAlternate(x, c) || isHome(x));
        expect(home.bare(c)).toBe(bare);
        const partner = CARDS.find((x) => RED[x] === RED[c] && SUIT[x] !== SUIT[c] && RANK[x] === RANK[c]! - 2);
        expect(home.safe(c)).toBe(RANK[c]! <= 2 || (bare && (partner === undefined || isHome(partner))));
      }
    }
  });

  it('bareInSuit waits for both copies of the card below', () => {
    const copies = new Uint8Array(52);
    expect([bareInSuit(copies, 13), bareInSuit(copies, 14)]).toEqual([true, false]);
    copies[13] = 1;
    expect(bareInSuit(copies, 14)).toBe(false);
    copies[13] = 2;
    expect(bareInSuit(copies, 14)).toBe(true);
  });
});

describe('Columns', () => {
  const rng = mulberry32(10);
  const make = (): [Columns, number[][], number[]] => {
    const cards = shuffle(CARDS, Math.floor(rng() * 1e9));
    const lists = [0, 1, 2, 3].map(() => cards.splice(0, Math.floor(rng() * 12)));
    // Some whole runs, so those are found too.
    if (rng() < 0.3) lists[0] = [...lists[0]!.slice(0, 3), ...Array.from({ length: 13 }, (_, i) => 13 * Math.floor(rng() * 1) + 12 - i)];
    const downs = lists.map((l) => Math.floor(rng() * Math.min(l.length, 4)));
    const cols = new Columns(4);
    cols.load(lists.map((l, c) => up(l, downs[c]!)), true);
    return [cols, lists, downs];
  };
  const read = (cols: Columns) => [0, 1, 2, 3].map((c) => Array.from({ length: cols.len[c]! }, (_, i) => cols.at(c, i)));

  it('measures what a plain look at the cards says', () => {
    for (let t = 0; t < 1500; t++) {
      const [cols, lists, downs] = make();
      expect(read(cols)).toEqual(lists);
      const run = (l: number[], down: number, fits: (a: number, b: number) => boolean) => {
        let n = l.length ? 1 : 0;
        while (n > 0 && l.length - n > down && fits(l[l.length - n]!, l[l.length - n - 1]!)) n++;
        return n;
      };
      lists.forEach((l, c) => {
        expect(cols.top(c)).toBe(l.at(-1) ?? 255);
        expect(cols.alternateRun(c)).toBe(run(l, downs[c]!, fitsAlternate));
        expect(cols.suitRun(c)).toBe(run(l, downs[c]!, fitsSuit));
        expect(cols.fullRun(c)).toBe(run(l, downs[c]!, fitsSuit) === 13 && RANK[l.at(-1)!] === 1 ? SUIT[l.at(-1)!] : -1);
        for (let k = 0; k <= l.length; k++) {
          const ranks = l.slice(0, l.length - k).map((x) => RANK[x]!);
          expect(cols.aboveLowest(c, k)).toBe(ranks.length ? ranks.length - 1 - ranks.indexOf(Math.min(...ranks)) : 0);
        }
      });
      expect(cols.empties()).toBe(lists.filter((l) => !l.length).length);
      expect(cols.firstEmpty()).toBe(lists.findIndex((l) => !l.length));
      expect(cols.blocked()).toBe(lists.reduce((n, l) => n + l.filter((x, i) => l.slice(0, i).some((y) => RANK[y]! < RANK[x]!)).length, 0));
      expect(cols.dump().split('\n')[0]).toBe(`t1: ${lists[0]!.map((x, i) => formatCard(x, i >= downs[0]!)).join(' ')}`);
    }
  });

  it('moves and puts back exactly', () => {
    for (let t = 0; t < 500; t++) {
      const [cols, lists] = make();
      const n = Math.floor(rng() * (lists[0]!.length + 1));
      cols.move(0, 1, n);
      expect(read(cols).slice(0, 2)).toEqual([lists[0]!.slice(0, lists[0]!.length - n), [...lists[1]!, ...lists[0]!.slice(lists[0]!.length - n)]]);
      cols.move(1, 0, n);
      cols.push(2, 7);
      expect(cols.pop(2)).toBe(7);
      const suit = cols.fullRun(0);
      if (suit >= 0) {
        cols.liftRun(0);
        cols.dropRun(0, suit);
      }
      expect(read(cols)).toEqual(lists);
    }
  });

  it('turns cards over, and refuses a face-down card on a face-up one', () => {
    const cols = new Columns(1);
    cols.load([up([5, 6], 1)], true);
    expect(cols.reveal(0)).toBe(0);
    cols.pop(0);
    expect([cols.reveal(0), cols.down[0]]).toEqual([1, 0]);
    cols.hide(0);
    expect(cols.down[0]).toBe(1);
    expect(() => new Columns(1).load([{ cards: [5, 6], up: [true, false] }], true)).toThrow('face-down card above');
    expect(() => new Columns(1).load([up([1, 2, 3])], false, 2)).toThrow('at most 2');
  });

  it('keys ignore the order of columns, and nothing else', () => {
    const key = (piles: { cards: number[]; up: boolean[] }[]) => {
      const cols = new Columns(piles.length);
      cols.load(piles, true);
      const acc = { lo: 0, hi: 0 };
      cols.addKeys(acc);
      const out = { lo: 0, hi: 0 };
      finish(acc, out);
      return `${out.lo},${out.hi}`;
    };
    const a = up([1, 2, 3], 1);
    const b = up([4, 5]);
    expect(key([a, b])).toBe(key([b, a]));
    const others = [[up([1, 3, 2], 1), b], [up([1, 2, 3], 2), b], [up([1, 2], 1), up([4, 5, 3])], [up([1, 2, 3, 4], 1), up([5])], [a, up([])]];
    expect(new Set([[a, b], ...others].map(key)).size).toBe(6);
  });
});

describe('hash', () => {
  it('addRange is add() of each, and a key is never the empty mark', () => {
    const rng = mulberry32(11);
    const seen = new Set<string>();
    for (let t = 0; t < 20_000; t++) {
      const list = Array.from({ length: 1 + Math.floor(rng() * 6) }, () => Math.floor(rng() * 52));
      const one = new Hasher().begin(3);
      for (const x of list) one.add(x);
      const a = one.end({ lo: 0, hi: 0 });
      expect(new Hasher().begin(3).addRange([9, ...list, 9], 1, list.length + 1).end({ lo: 0, hi: 0 })).toEqual(a);
      if (a.hi === 0) expect.fail('hi is 0');
      seen.add(`${list}|${a.lo},${a.hi}`);
    }
    // No two lists share a key.
    expect(new Set([...seen].map((s) => s.split('|')[1])).size).toBe(seen.size);
  });

  it('sums do not care about order', () => {
    const sum = (cards: number[], parts: Hash64[]) => {
      const acc = { lo: 0, hi: 0 };
      for (const c of cards) addCard(acc, c);
      for (const p of parts) addInto(acc, p);
      return acc;
    };
    const p = { lo: 5, hi: 6 };
    const q = { lo: 7, hi: 8 };
    expect(sum([1, 2, 3], [p, q])).toEqual(sum([3, 1, 2], [q, p]));
    expect(sum([1, 2, 3], [p, q])).not.toEqual(sum([1, 2, 4], [p, q]));
  });
});

it('MoveList: lowest priority first, ties as added, empty again after', () => {
  const rng = mulberry32(12);
  const list = new MoveList(64);
  for (let t = 0; t < 300; t++) {
    const added = Array.from({ length: Math.floor(rng() * 40) }, (_, move) => ({ move, p: Math.floor(rng() * 9) - 3 }));
    for (const { move, p } of added) list.add(move, p);
    const out = new Int32Array(64).fill(-1);
    expect(list.writeTo(out, 3)).toBe(added.length);
    const want = [...added].sort((a, b) => a.p - b.p || a.move - b.move).map((x) => x.move);
    expect(Array.from(out.subarray(0, 4 + added.length))).toEqual([-1, -1, -1, ...want, -1]);
    expect(list.length).toBe(0);
  }
});

it('SeenSet keeps each key once, through growing and clearing', () => {
  const rng = mulberry32(13);
  const set = new SeenSet(16);
  for (const n of [5000, 40]) {
    set.clear();
    const slow = new Set<string>();
    for (let k = 0; k < n; k++) {
      const lo = Math.floor(rng() * 90);
      const hi = 1 + Math.floor(rng() * 90);
      expect(set.has(lo, hi)).toBe(slow.has(`${lo},${hi}`));
      expect(set.add(lo, hi)).toBe(!slow.has(`${lo},${hi}`));
      slow.add(`${lo},${hi}`);
    }
    expect(set.size).toBe(slow.size);
  }
});
