// The bit engine's parts, one at a time, against what they replace: nanoseconds
// per operation, best of five. Run: node bench/run.ts --parts [name]
// A name picks the sections it is part of: `--parts piles`, `--parts freecell`.
import { Buckets } from '../src/search/buckets.ts';
import { fitsHome, nextBlack, packHome, safeHome } from '../src/bits/home.ts';
import { KeySet } from '../src/search/keys.ts';
import { LANE, parentsAmong, sitsOn } from '../src/bits/lanes.ts';
import { link, linkOf, setTop, unlink } from '../src/bits/links.ts';
import { KEY_WORDS, Piles, columnsKey } from '../src/bits/piles.ts';
import { short } from '../src/bits/ranks.ts';
import { getByte, highBit, insert, lowBit, popcount, setByte } from '../src/bits/words.ts';
import { mulberry32 } from '../src/cards/rng.ts';
import type { Game } from '../src/game.ts';
import { fitsAlternate } from '../src/math/build.ts';
import { SuitFoundations } from '../src/math/home.ts';
import { MoveList } from '../src/math/order.ts';
import { SeenSet } from '../src/search/seen.ts';
import { NodeHeap } from '../src/search/ints.ts';
import type { Case } from './bench.ts';

declare const performance: { now(): number };
declare const console: { log(...args: unknown[]): void };

let sink = 0; // keeps results used, so nothing is optimised away

function time(name: string, ops: number, body: () => number): number {
  let best = Infinity;
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    sink += body();
    best = Math.min(best, performance.now() - t0);
  }
  const ns = (best * 1e6) / ops;
  console.log(`  ${name.padEnd(34)} ${ns.toFixed(1).padStart(8)} ns`);
  return ns;
}

const N = 20_000;
const rng = mulberry32(3);
const words = Int32Array.from({ length: N * 4 }, () => (rng() * 2 ** 32) | 0);
const scores = Int32Array.from({ length: N }, () => 60 + Math.floor(rng() * 60));

/** Every part whose section name holds `only`. */
export function timeParts(cases: Record<string, Case>, only = ''): void {
  for (const [name, run] of Object.entries(SECTIONS)) {
    if (!name.includes(only)) continue;
    console.log(name);
    run();
  }
  for (const [name, c] of Object.entries(cases)) if (name.includes(only)) steps(name, c.game());
  if (sink === 0.5) console.log(sink);
}

/** Times `body(i)` over the N inputs. */
const each = (name: string, body: (i: number) => number) =>
  time(name, N, () => {
    let n = 0;
    for (let i = 0; i < N; i++) n += body(i);
    return n;
  });

const id = (i: number) => LANE[(words[i]! >>> 5) % 52]!;
const code = (i: number) => (words[i]! >>> 5) % 52;

const SECTIONS: Record<string, () => void> = {
  words: () => {
    const p = new Int32Array(4);
    const list = new Int32Array(16);
    each('nothing (the loop itself)', (i) => words[i]!);
    each('popcount', (i) => popcount(words[i]!));
    each('  by looping over the bits', (i) => {
      let n = 0;
      for (let x = words[i]!; x !== 0; x &= x - 1) n++;
      return n;
    });
    each('lowBit', (i) => lowBit(words[i]! | 1024));
    each('highBit', (i) => highBit(words[i]!));
    each('getByte', (i) => getByte(words, i, words[i]! & 7));
    each('setByte', (i) => (setByte(p, 0, i & 15, words[i]! & 255), p[0]!));
    each('insert, into up to 8', (i) => (insert(list, 0, i & 7, words[i]!), list[0]!));
  },
  lanes: () => {
    each('sitsOn', (i) => +sitsOn(id(i), id(i + 1)));
    each('  fitsAlternate', (i) => +fitsAlternate(code(i), code(i + 1)));
    each('parentsAmong', (i) => parentsAmong(id(i), words[i]!, words[i + 1]!));
  },
  home: () => {
    const counts = Array.from({ length: 256 }, () => [0, 0, 0, 0].map(() => Math.floor(rng() * 14)));
    const homes = Int32Array.from(counts, packHome);
    const slow = counts.map((c) => {
      const home = new SuitFoundations();
      home.count.set(c);
      return home;
    });
    each('fitsHome', (i) => +fitsHome(homes[i & 255]!, id(i)));
    each('  SuitFoundations.fits', (i) => +slow[i & 255]!.fits(code(i)));
    each('safeHome', (i) => +safeHome(homes[i & 255]!, id(i)));
    each('  SuitFoundations.safe', (i) => +slow[i & 255]!.safe(code(i)));
    each('nextBlack', (i) => nextBlack(homes[i & 255]!));
  },
  links: () => {
    const p = Int32Array.from({ length: 4 }, () => (rng() * 2 ** 32) | 0);
    const tops = Int32Array.of(0x3f3f3f3f, 0x3f3f3f3f, 0, 0);
    each('linkOf', (i) => linkOf(p, 0, id(i)));
    each('link, then unlink', (i) => (link(p, 0, id(i), i & 1), unlink(p, 0, id(i))));
    each('setTop', (i) => (setTop(tops, 0, 2, i & 7, id(i)), tops[2]!));
  },
  'move order': () => {
    const list = new MoveList(16);
    const out = new Int32Array(16);
    time('MoveList, 8 moves in and out', N, () => {
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < 8; j++) list.add(j, words[i + j]! & 63);
        list.writeTo(out, 0);
      }
      return out[0]!;
    });
    time('insert, the same as sorted ints', N, () => {
      for (let i = 0; i < N; i++) for (let j = 0; j < 8; j++) insert(out, 0, j, ((words[i + j]! & 63) << 12) | j);
      return out[0]!;
    });
  },
  'positions seen (20k adds, then the same 20k again)': () => {
    const seen = new SeenSet();
    time('SeenSet, 64-bit hash given', 2 * N, () => {
      seen.clear();
      let n = 0;
      for (let k = 0; k < 2; k++) for (let i = 0; i < N; i++) if (seen.add(words[i * 4]!, words[i * 4 + 1]! | 1)) n++;
      return n;
    });
    for (const width of [1, 4, 8]) {
      const keys = new KeySet(width);
      time(`KeySet, exact, ${width} word${width > 1 ? 's' : ''}`, 2 * N, () => {
        keys.clear();
        let n = 0;
        for (let k = 0; k < 2; k++) {
          for (let i = 0; i < N; i++) {
            const at = keys.next;
            for (let j = 0; j < width; j++) keys.keys[at + j] = words[(i * 4 + j) % words.length]!;
            if (keys.add()) n++;
          }
        }
        return n;
      });
    }
  },
  'best-first queue (20k pushes, 20k pops)': () => {
    const both = { NodeHeap: new NodeHeap(), Buckets: new Buckets() };
    for (const [name, queue] of Object.entries(both)) {
      time(name, 2 * N, () => {
        queue.clear();
        let n = 0;
        for (let i = 0; i < N; i++) queue.push(scores[i]!, i);
        while (queue.length > 0) n ^= queue.pop();
        return n;
      });
    }
  },
  piles: () => {
    const piles = new Piles();
    const out = new Int32Array(KEY_WORDS);
    const columns = words.map((x) => x & 1023);
    each('find, 1,000 or so columns', (i) => piles.find(0, words[i]! & 1023));
    each('columnsKey', (i) => (columnsKey(columns, i, 3, out, 0), out[0]!));
  },
  ranks: () => {
    each('short', (i) => +short(words[i]! & 0x7777777, words[i + 1]! & 0x3333333));
  },
};

const DEALS = 8;
const SPOTS = 256; // positions per deal, visited in turn: one position repeated would only time the branch predictor
const ROUNDS = 60;

/** Each step of a position, over positions from random walks of a few deals: the game against its twin. */
function steps<S>(name: string, game: Game<S>): void {
  const b = game.bits!;
  const w = b.words;
  const out = new Int32Array(game.maxMoves);
  const hash = { lo: 0, hi: 0 };
  const key = new Int32Array(b.keyWords);
  const p = new Int32Array(w * (SPOTS + 1));
  const spare = SPOTS * w;
  const walk = mulberry32(9);
  const parts: [string, (s: S, m: number) => number, (q: number, m: number) => number][] = [
    ['moves', (s) => game.moves(s, out, 0), (q) => b.moves(p, q, out, 0)],
    ['key', (s) => (game.hash(s, hash), hash.lo), (q) => (b.key(p, q, key, 0), key[0]!)],
    [
      'play and go back',
      (s, m) => (game.undo(s, game.play(s, m)), m),
      (q, m) => {
        for (let i = 0; i < w; i++) p[spare + i] = p[q + i]!;
        b.play(p, spare, m);
        return p[spare]!;
      },
    ],
  ];
  if (game.forced && b.forced) parts.push(['forced', (s) => game.forced!(s), (q) => b.forced!(p, q)]);
  if (game.score && b.score) parts.push(['score', (s) => game.score!(s), (q) => b.score!(p, q)]);
  if (game.dead && b.dead) parts.push(['dead', (s) => (game.dead!(s) ? 1 : 0), (q) => (b.dead!(p, q) ? 1 : 0)]);
  const total = parts.map(() => [0, 0]);

  for (let deal = 1; deal <= DEALS; deal++) {
    const layout = game.deal(deal);
    const states: S[] = [];
    const pick: number[] = [];
    let line: number[] = [];
    for (let tries = 0; states.length < SPOTS && tries < SPOTS * 20; tries++) {
      const s = game.load(layout);
      for (const m of line) game.play(s, m);
      const n = game.moves(s, out, 0);
      if (n === 0 || line.length > 80) {
        if (line.length === 0) break; // no first move in this deal
        line = [];
        continue;
      }
      const m = out[Math.floor(walk() ** 2 * n)]!;
      const q = states.length * w;
      if (!b.load(game.load(layout), p, q)) break;
      for (const x of line) b.play(p, q, x);
      states.push(s);
      pick.push(m);
      line.push(m);
    }
    const n = states.length;
    parts.forEach(([, plain, packed], i) => {
      for (let side = 0; side < 2; side++) {
        const t0 = performance.now();
        if (side === 0) for (let r = 0; r < ROUNDS; r++) for (let j = 0; j < n; j++) sink += plain(states[j]!, pick[j]!);
        else for (let r = 0; r < ROUNDS; r++) for (let j = 0; j < n; j++) sink += packed(j * w, pick[j]!);
        // The first deals warm the code up.
        if (deal > 2) total[i]![side]! += (performance.now() - t0) / (ROUNDS * n);
      }
    });
  }
  console.log(`${name}: one position, game then twin`);
  parts.forEach(([what], i) => {
    const [a, c] = total[i]!.map((x) => (x! * 1e6) / (DEALS - 2)) as [number, number];
    console.log(`  ${what.padEnd(18)} ${a.toFixed(0).padStart(6)} ns ${c.toFixed(0).padStart(6)} ns  x${(a / c).toFixed(1)}`);
  });
}
