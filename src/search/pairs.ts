// Proves a deal lost without playing it.
//
// Write the game as facts: "the 7 of clubs is home", "nothing lies on the 8 of
// hearts", "column 3 is empty". A move needs some facts, makes some true and
// some false. Asking which facts can ever be true is easy, but far too kind: a
// card can seem to be in two places, and one empty column holds four Kings.
//
// So ask it of pairs: which two facts can ever be true AT THE SAME TIME? Start
// with the pairs of the deal. A move can be made once all it needs can be true
// together. After it, what it makes true is true together, and so is anything
// else that can be true together with all it needs and that it doesn't undo.
// Go on until nothing is new. If two Kings can never be home together, the deal
// is lost. It never says so of a deal that can be won: a real game only ever
// has pairs that are found here. (Planners call this h2.)
//
// It says nothing about the deals it can't prove lost.
//
// This is for games that build down in alternating colours on seven columns,
// where whole piles move: Klondike and Yukon. wasm/src/pairs.rs is the same in
// Rust. The answer doesn't depend on the order moves are tried in, so the two
// needn't be alike in how they get there.

import type { Card } from '../cards/cards.ts';
import type { Columns } from '../math/columns.ts';

/** A deal: the talon, in the order it's drawn, and the columns. A card in neither is home. */
export interface PairsDeal {
  readonly talon: ArrayLike<Card>;
  /** Only every third card of the talon comes up. */
  readonly thirds: boolean;
  readonly cols: Columns;
}

interface Move {
  readonly needs: readonly number[];
  readonly makes: readonly number[];
  /** Facts that can't be true after it. */
  readonly gone: Int32Array;
  last: number;
}

const COLS = 7;
const KING = 12;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/** The two cards that `card` goes on: a rank up, in the other colour. */
const parentsOf = (card: number) => (card < 13 || card >= 39 ? [1, 2] : [0, 3]).map((suit) => suit * 13 + (card % 13) + 1);

export function hopeless({ talon, thirds, cols }: PairsDeal): boolean {
  let facts = 0;
  /** A number for each fact of a kind. */
  const kind = (count: number) => {
    const from = facts;
    facts += count;
    return (i: number) => from + i;
  };
  // Where a card is. On its parents: `onto[0]` and `onto[1]`. A card stays "dealt" while it hasn't left the card it was dealt on.
  const dealt = kind(52);
  const inTalon = kind(52);
  const onto = [kind(52), kind(52)] as const;
  const home = kind(52);
  /** Face up on the table with nothing on it. */
  const clear = kind(52);
  const up = kind(52);
  const empty = kind(COLS);
  const king = range(4).map(() => kind(COLS)); // by suit, the column whose bottom he moved to
  // The talon by threes: a card before this place is gone, two are, and the card in this place is.
  const one = kind(talon.length);
  const two = kind(talon.length);
  const out = kind(talon.length);
  // A card can't go onto its parent while that lies on top of it, in its own pile. By card and parent: something in between has moved.
  const apart = new Map<string, { fact: number; between: Card[] }>();

  const start: number[] = [];
  const under = new Map<number, number>();
  const column = new Map<number, number>();
  const open = new Set<number>();
  const places = new Map<number, number>();
  for (let i = 0; i < talon.length; i++) places.set(talon[i]!, i);
  for (let c = 0; c < COLS; c++) {
    const pile = range(cols.len[c]!).map((i) => cols.at(c, i));
    if (pile.length === 0) start.push(empty(c));
    for (let i = 0; i < pile.length; i++) {
      const x = pile[i]!;
      column.set(x, c);
      if (i > 0) under.set(x, pile[i - 1]!);
      if (i >= cols.down[c]!) {
        open.add(x);
        start.push(up(x));
      }
      if (i === pile.length - 1) start.push(clear(x));
      if (x % 13 === KING || talon.length > 0) continue; // where there's a talon, what's face up is in order
      for (let j = i + 1; j < pile.length; j++) {
        if (parentsOf(x).includes(pile[j]!)) apart.set(`${x} ${pile[j]}`, { fact: facts++, between: pile.slice(i + 1, j + 1) });
      }
    }
  }
  for (let x = 0; x < 52; x++) start.push(column.has(x) ? dealt(x) : places.has(x) ? inTalon(x) : home(x));

  const words = Math.ceil(facts / 32);
  const row = (...some: number[]) => {
    const r = new Int32Array(words);
    for (const f of some) r[f >> 5]! |= 1 << f;
    return r;
  };
  const moves: Move[] = [];
  const add = (needs: number[], makes: number[], gone: number[]) => moves.push({ needs, makes, gone: row(...gone), last: 0 });
  /** What moving a card does away with, and what filling or emptying a column does. */
  const moved = (x: number) => [dealt(x), inTalon(x), onto[0](x), onto[1](x), home(x), ...(x % 13 === KING ? range(COLS).map(king[(x / 13) | 0]!) : [])];
  const filled = (c: number) => [empty(c), ...king.map((k) => k(c))];

  for (let x = 0; x < 52; x++) {
    const suit = (x / 13) | 0;
    const rank = x % 13;
    /** To its foundation, a parent or an empty column, from one place: what that needs, what it opens up, and what that changes. */
    const leave = (needs: number[], opens: number[], changes: number[], from: 'talon' | 'dealt' | 0 | 1 | 'column') => {
      const gone = [...moved(x), ...changes];
      const fresh = from === 'talon' ? [clear(x)] : []; // it had no top to be clear before
      add([...needs, ...(from === 'talon' ? [] : [clear(x)]), ...(rank > 0 ? [home(x - 1)] : [])], [...opens, home(x)], [...gone, clear(x)]);
      if (rank < KING) {
        parentsOf(x).forEach((y, w) => {
          if (from === w) return;
          const between = apart.get(`${x} ${y}`);
          add([...needs, clear(y), ...(between ? [between.fact] : [])], [...opens, ...fresh, onto[w]!(x)], [...gone, ...fresh, clear(y), home(y), inTalon(y)]);
        });
      } else if (from === 'talon' || (from === 'dealt' && under.has(x))) {
        for (let c = 0; c < COLS; c++) add([...needs, empty(c)], [...opens, ...fresh, king[suit]!(c)], [...gone, ...fresh, ...filled(c)]);
      }
    };

    if (column.has(x)) {
      const opens = [...apart.values()].filter((a) => a.between.includes(x)).map((a) => a.fact);
      const u = under.get(x);
      if (u === undefined) leave([dealt(x), up(x)], [...opens, empty(column.get(x)!)], filled(column.get(x)!), 'dealt');
      else leave([dealt(x), up(x)], [...opens, clear(u), ...(open.has(u) ? [] : [up(u)])], [clear(u)], 'dealt');
    }
    const i = places.get(x);
    if (i !== undefined && !thirds) leave([inTalon(x)], [], [], 'talon');
    if (i !== undefined && thirds) {
      // The third of each three comes up, and so does the last. The first of a three needs one card before it gone, the
      // second needs two. Or the card after it is gone: then this one lies there.
      const last = talon.length - 1;
      const ways = i % 3 === 2 || i === last ? [[]] : [[i % 3 === 0 ? one(i) : two(i)], [out(i + 1)]];
      const later = range(last).filter((j) => j > i);
      for (const way of ways) {
        leave([inTalon(x), ...way], [...later.filter((j) => j % 3 === 0).map(one), out(i)], [], 'talon');
      }
    }
    if (rank < KING) {
      parentsOf(x).forEach((y, w) => {
        leave([onto[w]!(x)], [clear(y)], [clear(y)], w as 0 | 1);
        // And back from its foundation.
        if (rank > 0) add([home(x), clear(y)], [onto[w]!(x), clear(x)], [...moved(x), clear(x), clear(y), home(y), inTalon(y), home(x + 1)]);
      });
    } else {
      for (let c = 0; c < COLS; c++) {
        leave([king[suit]!(c)], [empty(c)], filled(c), 'column');
        add([home(x), empty(c)], [king[suit]!(c), clear(x)], [...moved(x), clear(x), ...filled(c)]);
      }
    }
  }

  if (thirds) {
    for (let b = 1; b < talon.length; b++) {
      const later = range(talon.length - 1).filter((j) => j > b && j % 3 === 1);
      if (later.length > 0) for (let a = 0; a < b; a++) add([out(a), out(b)], later.map(two), []);
    }
  }

  // What each fact can be true together with. A fact that can be true at all can be with itself.
  const rows = range(facts).map(() => new Int32Array(words));
  const can = (f: number, g: number) => (rows[f]![g >> 5]! >>> g) & 1;
  for (const f of start) rows[f]!.set(row(...start));
  const when = new Int32Array(facts).fill(1); // when its row last changed: a move none of whose rows did has nothing new to say
  const kings = range(4).map((suit) => home(suit * 13 + KING));
  const all = new Int32Array(words);
  for (let now = 1; ; ) {
    let news = false;
    for (const m of moves) {
      if (m.needs.every((f) => when[f]! <= m.last)) continue;
      m.last = now;
      if (!m.needs.every((f) => m.needs.every((g) => can(f, g)))) continue;
      for (let w = 0; w < words; w++) all[w] = m.needs.reduce((x, f) => x & rows[f]![w]!, ~m.gone[w]!);
      for (const f of m.makes) all[f >> 5]! |= 1 << f;
      now++;
      for (const f of m.makes) {
        for (let w = 0; w < words; w++) {
          let fresh = all[w]! & ~rows[f]![w]!;
          if (fresh === 0) continue;
          news = true;
          when[f] = now;
          rows[f]![w]! |= fresh;
          for (; fresh !== 0; fresh &= fresh - 1) {
            const g = (w << 5) | (31 - Math.clz32(fresh & -fresh));
            rows[g]![f >> 5]! |= 1 << f;
            when[g] = now;
          }
        }
      }
    }
    if (kings.every((f) => kings.every((g) => can(f, g)))) return false;
    if (!news) return true;
  }
}
