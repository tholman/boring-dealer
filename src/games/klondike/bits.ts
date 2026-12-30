// Klondike packed. All that counts is what is home, how much of each dealt
// column is untouched, which talon cards are left and where the draw stands
// (see rules.ts). That is 74 bits, so a key is three integers and exact. A
// position also says which of its two possible parents holds each card built
// onto the table, and what is on top of each column, to find the moves.
//
// Words: home counts (4 bits a suit) | untouched cards per column (4 bits) |
// talon: 24 cards left, drawn << 24, reversed << 29 | cards on their lower
// parent, black and red | on their upper parent, black and red | the top card
// of each column, a byte each. The same tops as two lanes follow, for finding
// what can land on them.

import type { KlondikeScore, KlondikeState } from './rules.ts';
import { MoveList } from '../../math/order.ts';
import type { BitGame } from '../../bit-game.ts';
import { ALL_HOME, SUIT_SHIFT, fitsHome, homeShift, homeTotal, nextBlack, nextRed, packHome, safeHome } from '../../bits/home.ts';
import { LANE, NONE, parentsAmong, rankOfLane, sitsOn } from '../../bits/lanes.ts';
import { link, linkOf, setTop, unlink } from '../../bits/links.ts';
import { getByte, lowBit, popcount } from '../../bits/words.ts';

const HOME = 0;
const LEFT = 1;
const TALON = 2;
const ON = 3;
const TOPS = 7;
const OPEN = 9;
const WORDS = 11;
const COLS = 7;
const TF = 0;
const PF = 1;
const TT = 2;
const PT = 3;
const FT = 4;
const TH = 5;
/** Ids of the aces by suit (S, H, D, C); a card is its ace + 2 * (rank - 1). */
const ACE = [0, 32, 33, 1];

/** The Kings of a lane, the lower bit of every pair of twins (one rank, one colour), and a whole lane. */
const KINGS = 3 << 24;
const TWINS = 0x1555555;
const LANE_ALL = (1 << 26) - 1;
/** Every third place in the talon. */
const THIRDS = 0b100100100100100100100100;
/** What goes on these ranks of the other lane, both twins: a rank down. */
const below = (ranks: number): number => (ranks | (ranks << 1)) >>> 2;
/** Of each card's two parents in the other lane, the lower. */
const above = (set: number): number => ((set | (set >>> 1)) & TWINS) << 2;
/** The cards of a suit below the first of these. */
const upTo = (out: number, suit: number): number => ((out & -out) - 1) & suit;
/** The first `count` cards of a suit, on the lower bits. */
const homeOf = (count: number): number => ((1 << (2 * count)) - 1) & TWINS;

export function klondikeBits(draw: 1 | 3, reverse: boolean, maxMoves: number, W: KlondikeScore): BitGame<KlondikeState> {
  const list = new MoveList(maxMoves);
  const thirds = draw === 3 && !reverse;
  // Fixed for a deal.
  const dealt = new Uint8Array(COLS * 16);
  const talon = new Uint8Array(24);
  const talonAt = new Uint8Array(64);
  // Scratch.
  const cards = new Uint8Array(24);
  const tops = new Uint8Array(COLS);
  const reachP = new Uint8Array(64);
  const reachR = new Uint8Array(64);
  const under = new Int32Array(COLS * 32); // by column and untouched cards: the cards under the last of them, black and red

  /** Takes `id`, the foot of what is moving, off column c; returns what it sat on. */
  function lift(p: Int32Array, q: number, c: number, id: number): number {
    const on = unlink(p, q + ON, id);
    if (on !== NONE) return on;
    const n = (p[q + LEFT]! >>> (4 * c)) & 15;
    if (n === 0) return NONE; // a King that came to an empty column
    p[q + LEFT]! -= 1 << (4 * c);
    if (n === 1) return NONE;
    const next = dealt[c * 16 + n - 2]!;
    // A King at the foot of its own column is as one that came to an empty one.
    if (n === 2 && rankOfLane(next) === 13) p[q + LEFT]! -= 1 << (4 * c);
    return next;
  }

  /** `id` goes on the card `on`; a King on NONE needs no link. */
  function land(p: Int32Array, q: number, id: number, on: number): void {
    if (on !== NONE) link(p, q + ON, id, on);
  }

  /** The talon in draw order, into `cards`. */
  function readTalon(p: Int32Array, q: number): number {
    const t = p[q + TALON]!;
    let n = 0;
    for (let x = t & 0xffffff; x !== 0; x &= x - 1) cards[n++] = talon[lowBit(x)]!;
    if (t >>> 29) {
      for (let i = 0, j = n - 1; i < j; i++, j--) {
        const x = cards[i]!;
        cards[i] = cards[j]!;
        cards[j] = x;
      }
    }
    return n;
  }

  /** Where a talon move can start, of n cards, into reachP and reachR: on from here, then each later pass. Returns how many. */
  function reach(p: Int32Array, q: number, n: number): number {
    if (n === 0) return 0;
    const drawn = (p[q + TALON]! >>> 24) & 31;
    // `was`: positions seen, per direction.
    let k = 0;
    let was = 1;
    let wasBack = 1;
    if (drawn > 0) {
      was |= 1 << drawn;
      reachP[k] = drawn;
      reachR[k++] = 0;
    }
    for (let pass = 0; pass < (reverse ? 3 : 2); pass++) {
      const r = reverse ? pass : 0;
      for (let x = pass === 0 ? drawn + draw : draw; ; x += draw) {
        const pos = x < n ? x : n;
        const bit = 1 << pos;
        if (!((r & 1 ? wasBack : was) & bit)) {
          if (r & 1) wasBack |= bit;
          else was |= bit;
          reachP[k] = pos;
          reachR[k++] = r;
        }
        if (x >= n) break;
      }
    }
    return k;
  }

  /** The first column `id` can land on, or -1. */
  function room(p: Int32Array, q: number, id: number): number {
    const king = rankOfLane(id) === 13;
    if (!king && !parentsAmong(id, p[q + OPEN]!, p[q + OPEN + 1]!)) return -1;
    for (let b = 0; b < COLS; b++) if (king ? tops[b] === NONE : sitsOn(id, tops[b]!)) return b;
    return -1;
  }

  // Lanes for moves(), black and red.
  const free = new Int32Array(2); // cards that can land whenever there is room
  const feet = new Int32Array(2); // cards that would leave an empty column
  const spare = new Int32Array(2); // draw 1: the talon
  const gone = new Int32Array(2); // cards home
  const holds = new Int32Array(2); // a useful card could land on these
  const back = new Int32Array(2); // worth taking back from the foundation

  /** Fills holds and back, a rank at a time. `king`: some King wants an empty column. Returns whether one does. */
  function weigh(king: boolean): boolean {
    const f0 = king ? free[0]! | feet[0]! : free[0]!;
    const f1 = king ? free[1]! | feet[1]! : free[1]!;
    let [h0, h1, b0, b1] = [0, 0, 0, 0];
    let [u0, u1, v0, v1] = [0, 0, 0, 0]; // the rank below: useful cards, and those worth taking back
    for (let at = 2; at < 26; at += 2) {
      const on0 = at > 2 && u1 !== 0 ? 3 : 0;
      const on1 = at > 2 && u0 !== 0 ? 3 : 0;
      v0 = at > 2 ? on0 | v0 : 0;
      v1 = at > 2 ? on1 | v1 : 0;
      u0 = ((f0 >>> at) | (on0 & (spare[0]! >>> at)) | (v0 & (gone[0]! >>> at))) & 3;
      u1 = ((f1 >>> at) | (on1 & (spare[1]! >>> at)) | (v1 & (gone[1]! >>> at))) & 3;
      h0 |= on0 << at;
      h1 |= on1 << at;
      b0 |= v0 << at;
      b1 |= v1 << at;
    }
    holds[0] = h0;
    holds[1] = h1;
    back[0] = b0;
    back[1] = b1;
    return (u0 | u1) !== 0;
  }

  /** Something would land on `id`, and couldn't do so already on its twin. */
  const needed = (p: Int32Array, q: number, id: number): boolean => ((holds[id >> 5]! >>> id) & 1) === 1 && ((p[q + OPEN + (id >> 5)]! >>> (id ^ 1)) & 1) === 0;

  /** Some face-down card can never be turned up: isStuck in rules.ts, on sets of cards, black and red. */
  function stuck(p: Int32Array, q: number): boolean {
    let hidden0 = 0;
    let hidden1 = 0;
    let left = p[q + LEFT]!;
    let empty = false;
    let kings0 = KINGS; // Kings with none face down under them, once cut down to those on the table
    let kings1 = KINGS;
    for (let c = 0; c < COLS; c++) {
      const n = (left >>> (4 * c)) & 15;
      hidden0 |= under[c * 32 + 2 * n]!;
      hidden1 |= under[c * 32 + 2 * n + 1]!;
      if (getByte(p, q + TOPS, c) === NONE) empty = true;
      if (n < 2) continue;
      const foot = dealt[c * 16 + n - 1]!;
      if (foot < 32) kings0 &= ~(1 << foot);
      else kings1 &= ~(1 << foot);
    }
    if ((hidden0 | hidden1) === 0) return false;
    // At hand: home, or in the talon.
    const home = p[q + HOME]!;
    let hand0 = homeOf(home & 15) | (homeOf((home >>> 4) & 15) << 1);
    let hand1 = homeOf((home >>> 8) & 15) | (homeOf((home >>> 12) & 15) << 1);
    let table0 = LANE_ALL & ~(hand0 | hidden0);
    let table1 = LANE_ALL & ~(hand1 | hidden1);
    // The talon's places as bits: all, those that can be reached, and those of cards that could be taken.
    const n = readTalon(p, q);
    const all = (1 << n) - 1;
    const drawn = (p[q + TALON]! >>> 24) & 31;
    let near = thirds && n > 0 ? all & (THIRDS | (drawn > 0 ? (THIRDS >>> 2) << (drawn - 1) : 0) | (1 << (n - 1))) : all;
    let taken = 0;
    for (let i = 0; i < n; i++) {
      const id = cards[i]!;
      const lane = near & (1 << i) ? 1 << id : 0;
      if (id < 32) {
        hand0 |= lane;
        table0 &= ~(1 << id);
      } else {
        hand1 |= lane;
        table1 &= ~(1 << id);
      }
    }
    kings0 &= table0;
    kings1 &= table1;
    const low0 = p[q + ON]!;
    const low1 = p[q + ON + 1]!;
    const high0 = p[q + ON + 2]!;
    const high1 = p[q + ON + 3]!;
    let goes0 = 0;
    let goes1 = 0;
    for (let changed = true; changed; ) {
      changed = false;
      const stay0 = (low0 | high0) & ~goes0;
      const stay1 = (low1 | high1) & ~goes1;
      const pins0 = stay0 & ~below(table1 & (table1 >>> 1) & TWINS);
      const pins1 = stay1 & ~below(table0 & (table0 >>> 1) & TWINS);
      // Could go home: each suit, up to its first one out of reach or pinned down.
      const out0 = ~(table0 | hand0) | above(pins1 & low1) | (above(pins1 & high1) << 1);
      const out1 = ~(table1 | hand1) | above(pins0 & low0) | (above(pins0 & high0) << 1);
      const g0 = goes0 | upTo(out0 & TWINS, TWINS) | upTo(out0 & (TWINS << 1), TWINS << 1);
      const g1 = goes1 | upTo(out1 & TWINS, TWINS) | upTo(out1 & (TWINS << 1), TWINS << 1);
      if (g0 !== goes0 || g1 !== goes1) changed = true;
      goes0 = g0;
      goes1 = g1;
      // Could land, those at hand first.
      const free0 = ~(((stay0 & TWINS) << 1) | ((stay0 >>> 1) & TWINS));
      const free1 = ~(((stay1 & TWINS) << 1) | ((stay1 >>> 1) & TWINS));
      let lands0: number;
      let lands1: number;
      for (;;) {
        lands0 = (below((table1 | (table1 >>> 1)) & TWINS) & free0) | below(table1 & (table1 >>> 1) & TWINS) | (empty ? KINGS : 0);
        lands1 = (below((table0 | (table0 >>> 1)) & TWINS) & free1) | below(table0 & (table0 >>> 1) & TWINS) | (empty ? KINGS : 0);
        const more0 = lands0 & hand0 & ~table0;
        const more1 = lands1 & hand1 & ~table1;
        if ((more0 | more1) === 0) break;
        table0 |= more0;
        table1 |= more1;
        changed = true;
      }
      if (!empty && (goes0 & kings0) | (goes1 & kings1)) empty = changed = true;
      if (near !== all) {
        for (let x = near & ~taken; x !== 0; x &= x - 1) {
          const i = lowBit(x);
          const id = cards[i]!;
          if (((id < 32 ? goes0 | table0 : goes1 | table1) >>> id) & 1) taken |= 1 << i;
        }
        // The one before each, and all after the first that wait for one, after the second for two.
        const first = taken & -taken;
        const second = (taken ^ first) & -(taken ^ first);
        let more = taken >>> 1;
        if (first !== 0) more |= (THIRDS >>> 2) & ~(first | (first - 1));
        if (second !== 0) more |= (THIRDS >>> 1) & ~(second | (second - 1));
        more &= all & ~near;
        near |= more;
        if (more !== 0) changed = true;
        for (; more !== 0; more &= more - 1) {
          const id = cards[lowBit(more)]!;
          if (id < 32) hand0 |= 1 << id;
          else hand1 |= 1 << id;
        }
      }
      for (let c = 0; c < COLS; c++) {
        for (let n = (left >>> (4 * c)) & 15; n > 0; n--) {
          const foot = dealt[c * 16 + n - 1]!;
          if ((((foot < 32 ? goes0 | lands0 : goes1 | lands1) >>> foot) & 1) === 0) break;
          left -= 1 << (4 * c);
          changed = true;
          if (n === 1) empty = true;
          else {
            const next = dealt[c * 16 + n - 2]!;
            if (next < 32) table0 |= 1 << next;
            else table1 |= 1 << next;
          }
        }
      }
    }
    return (left & 0x0eeeeeee) !== 0 || near !== all; // down to one card a column, all are face up
  }

  return {
    words: WORDS,
    keyWords: 3,

    load(s, p, q) {
      p.fill(0, q, q + WORDS);
      p[q + TOPS] = p[q + TOPS + 1] = 0x3f3f3f3f;
      talonAt.fill(255);
      p[q + HOME] = packHome(s.home.count);
      for (let c = 0; c < COLS; c++) {
        const len = s.cols.len[c]!;
        if (len === 0) continue;
        const untouched = s.cols.down[c]! + 1;
        if (untouched > 15) return false;
        for (let i = 0; i < len; i++) {
          const id = LANE[s.cols.at(c, i)]!;
          if (i < untouched) {
            dealt[c * 16 + i] = id;
          } else land(p, q, id, getByte(p, q + TOPS, c));
          setTop(p, q + TOPS, q + OPEN, c, id);
        }
        for (let n = 2; n <= untouched; n++) {
          const below = dealt[c * 16 + n - 2]!;
          for (const lane of [0, 1]) under[c * 32 + 2 * n + lane] = under[c * 32 + 2 * n - 2 + lane]! | (below >> 5 === lane ? 1 << below : 0);
        }
        if (untouched > 1 || rankOfLane(dealt[c * 16]!) !== 13) p[q + LEFT]! |= untouched << (4 * c);
      }
      for (let i = 0; i < s.talonLen; i++) {
        const id = LANE[s.talon[i]!]!;
        talon[i] = id;
        talonAt[id] = i;
      }
      p[q + TALON] = ((1 << s.talonLen) - 1) | (s.drawn << 24);
      return true;
    },

    moves(p, q, out, at) {
      const home = p[q + HOME]!;
      free.fill(0);
      feet.fill(0);
      spare.fill(0);
      gone.fill(0);
      let full = true;
      for (let c = 0; c < COLS; c++) {
        const t = (tops[c] = getByte(p, q + TOPS, c));
        if (t === NONE) full = false;
        else if (fitsHome(home, t)) list.add(TF | (c << 3), 0);
      }
      for (let suit = 0; suit < 4; suit++) {
        const count = (home >>> SUIT_SHIFT[suit]!) & 15;
        gone[suit === 1 || suit === 2 ? 1 : 0]! |= ((1 << (2 * count)) - 1) & (ACE[suit]! & 1 ? 0xaaaaaaaa : 0x55555555);
        if (count < 1 || count === 13) continue;
        // The next card of the suit, if something lies on it.
        const id = ACE[suit]! + 2 * count;
        const child = (((id >> 5) ^ 1) << 5) | (2 * (count - 1));
        const head = linkOf(p, q + ON, child) === id ? child : linkOf(p, q + ON, child | 1) === id ? child | 1 : NONE;
        if (head === NONE) continue;
        free[head >> 5]! |= 1 << head;
        const b = room(p, q, head);
        if (b < 0) continue;
        for (let a = 0; a < COLS; a++) {
          // Its column is the one whose run comes down through it.
          let n = 0;
          let x = tops[a]!;
          for (; x !== NONE && rankOfLane(x) <= count; x = linkOf(p, q + ON, x)) n++;
          if (x === id) list.add(TH | (a << 3) | (b << 8) | (n << 11), 1);
        }
      }
      const n = readTalon(p, q);
      const k = reach(p, q, n);
      const draws = draw === 1 ? spare : free;
      for (let i = 0; i < k; i++) {
        const id = reachR[i]! & 1 ? cards[n - reachP[i]!]! : cards[reachP[i]! - 1]!;
        draws[id >> 5]! |= 1 << id;
        if (fitsHome(home, id)) list.add(PF | (reachP[i]! << 3) | (reachR[i]! << 15), 10);
      }
      for (let a = 0; a < COLS; a++) {
        const left = (p[q + LEFT]! >>> (4 * a)) & 15;
        if (left === 0) continue;
        const foot = dealt[a * 16 + left - 1]!;
        if (left === 1) {
          feet[foot >> 5]! |= 1 << foot;
          continue;
        }
        free[foot >> 5]! |= 1 << foot;
        const b = room(p, q, foot);
        if (b >= 0) list.add(TT | (a << 3) | (b << 8) | ((rankOfLane(foot) - rankOfLane(tops[a]!) + 1) << 11), 21 - left);
      }
      const king = weigh(false) && weigh(true);
      for (let i = 0; i < k; i++) {
        const id = reachR[i]! & 1 ? cards[n - reachP[i]!]! : cards[reachP[i]! - 1]!;
        const b = draw === 3 || needed(p, q, id) ? room(p, q, id) : -1;
        if (b >= 0) list.add(PT | (reachP[i]! << 3) | (b << 8) | (reachR[i]! << 15), rankOfLane(id) === 13 ? 40 : 30);
      }
      if (king && full) {
        for (let a = 0; a < COLS; a++) {
          if (((p[q + LEFT]! >>> (4 * a)) & 15) !== 1) continue;
          const foot = dealt[a * 16]!;
          const b = room(p, q, foot);
          if (b >= 0) list.add(TT | (a << 3) | (b << 8) | ((rankOfLane(foot) - rankOfLane(tops[a]!) + 1) << 11), 55);
        }
      }
      for (let suit = 0; suit < 4; suit++) {
        const count = (home >>> SUIT_SHIFT[suit]!) & 15;
        if (count < 3) continue;
        const id = ACE[suit]! + 2 * (count - 1);
        const b = (back[id >> 5]! >>> (id - 2)) & 1 || needed(p, q, id) ? room(p, q, id) : -1;
        if (b >= 0) list.add(FT | (suit << 3) | (b << 8), 80);
      }
      return list.writeTo(out, at);
    },

    play(p, q, m) {
      const from = (m >>> 3) & 31;
      const to = (m >>> 8) & 7;
      switch (m & 7) {
        case TF: {
          const id = getByte(p, q + TOPS, from);
          setTop(p, q + TOPS, q + OPEN, from, lift(p, q, from, id));
          p[q + HOME]! += 1 << homeShift(id);
          return;
        }
        case TT:
        case TH: {
          const top = getByte(p, q + TOPS, from);
          let head = top;
          for (let i = ((m >>> 11) & 15) - 1; i > 0; i--) head = linkOf(p, q + ON, head);
          setTop(p, q + TOPS, q + OPEN, from, lift(p, q, from, head));
          land(p, q, head, getByte(p, q + TOPS, to));
          setTop(p, q + TOPS, q + OPEN, to, top);
          if ((m & 7) === TH) {
            const id = getByte(p, q + TOPS, from);
            setTop(p, q + TOPS, q + OPEN, from, lift(p, q, from, id));
            p[q + HOME]! += 1 << homeShift(id);
          }
          return;
        }
        case FT: {
          const shift = SUIT_SHIFT[from]!;
          const id = ACE[from]! + 2 * (((p[q + HOME]! >>> shift) & 15) - 1);
          p[q + HOME]! -= 1 << shift;
          land(p, q, id, getByte(p, q + TOPS, to));
          setTop(p, q + TOPS, q + OPEN, to, id);
          return;
        }
        default: {
          const r = (m >>> 15) & 3;
          const n = readTalon(p, q);
          const id = r & 1 ? cards[n - from]! : cards[from - 1]!;
          const t = p[q + TALON]!;
          const left = (t & 0xffffff) ^ (1 << talonAt[id]!);
          // One card or none reads the same both ways.
          const way = left & (left - 1) ? (t >>> 29) ^ (r & 1) : 0;
          p[q + TALON] = left | ((from - 1) << 24) | (way << 29);
          if ((m & 7) === PF) p[q + HOME]! += 1 << homeShift(id);
          else {
            land(p, q, id, getByte(p, q + TOPS, to));
            setTop(p, q + TOPS, q + OPEN, to, id);
          }
        }
      }
    },

    forced(p, q) {
      const home = p[q + HOME]!;
      // Is the next card of any suit on top at all? Mostly not.
      if (nextBlack(home) & p[q + OPEN]! || nextRed(home) & p[q + OPEN + 1]!) {
        for (let c = 0; c < COLS; c++) {
          const t = getByte(p, q + TOPS, c);
          if (t !== NONE && fitsHome(home, t) && safeHome(home, t)) return TF | (c << 3);
        }
      }
      if (draw === 1 && !reverse) {
        const n = readTalon(p, q);
        for (let i = 0; i < n; i++) if (fitsHome(home, cards[i]!) && safeHome(home, cards[i]!)) return PF | ((i + 1) << 3);
      }
      return -1;
    },

    won: (p, q) => p[q + HOME] === ALL_HOME,
    deadLate: draw === 3,
    dead: stuck,

    score(p, q) {
      const home = p[q + HOME]!;
      const inTalon = p[q + TALON]! & 0xffffff;
      let sum = W.home * (52 - homeTotal(home)) + W.talon * popcount(inTalon);
      for (let x = p[q + LEFT]!; x !== 0; x >>>= 4) {
        const down = Math.max(0, (x & 15) - 1);
        sum += W.down * down + (W.under * down * (down - 1)) / 2;
      }
      for (let x = inTalon; x !== 0; x &= x - 1) if (fitsHome(home, talon[lowBit(x)]!)) sum += W.next;
      return sum;
    },

    mood(p, q, likes) {
      let sum = 0;
      for (let suit = 0; suit < 4; suit++) sum -= likes[suit]! * ((p[q + HOME]! >>> SUIT_SHIFT[suit]!) & 15);
      for (let c = 0; c < 7; c++) sum += likes[4 + c]! * Math.max(0, ((p[q + LEFT]! >>> (4 * c)) & 15) - 1);
      return sum;
    },

    key(p, q, out, at) {
      const t = p[q + TALON]!;
      const drawn = (t >>> 24) & 31;
      // Every third card and the last can be had from anywhere: standing there is standing at the start.
      const start = draw === 1 || drawn % 3 === 0 || drawn === popcount(t & 0xffffff);
      out[at] = p[q + HOME]!;
      out[at + 1] = p[q + LEFT]!;
      out[at + 2] = start ? t & 0xffffff : t;
    },
  };
}
