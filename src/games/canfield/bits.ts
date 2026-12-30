// Canfield packed. All that counts is what is home, what is left of the
// reserve and the talon, and the bottom card of each column (see rules.ts):
// a key is four integers and exact. A position also says which of its two
// possible parents holds each card built onto the table, and each column's
// top, to find the moves.
//
// Cards are lane ids (bits/lanes.ts) with ranks counted from the one the
// foundations start at, so only a column can go round: the last rank lies on
// the first.
//
// Words: home counts (4 bits a suit) | the talon's cards left, 32 of them |
// the other two, drawn << 8, reserve << 16 | cards on their lower parent,
// black and red | on their upper parent, black and red | the top card of each
// column, a byte each | the bottom card of each.

import type { CanfieldScore, CanfieldState } from './rules.ts';
import type { BitGame } from '../../bit-game.ts';
import { ALL_HOME, SUIT_SHIFT, fitsHome, homeShift, homeTotal, packHome } from '../../bits/home.ts';
import { LANE, NONE } from '../../bits/lanes.ts';
import { getByte, insert, lowBit, popcount, setByte } from '../../bits/words.ts';
import { MoveList } from '../../math/order.ts';

const HOME = 0;
const TALON = 1;
const REST = 2;
const ON = 3;
const TOPS = 7;
const FEET = 8;
const WORDS = 9;
const COLS = 4;
const DRAW = 3;
const TALON_MAX = 34;
const ROUND = 26; // a column this long blurs: see rules.ts
const TF = 0;
const RF = 1;
const PF = 2;
const TT = 3;
const RT = 4;
const PT = 5;
const TH = 6;
const DRAWN = 0xff00;
const DECK = 0x3ffffff; // a colour's cards
const EVEN = 0x1555555; // the lower card of each pair

/** The lower of the two cards that could hold `id`; the other is one more. */
const parentOf = (id: number): number => ((id & 32) ^ 32) | (((id & 31) >> 1) === 12 ? 0 : ((id & 31) | 1) + 1);
const sitsOn = (id: number, on: number): boolean => on !== NONE && parentOf(id) === (on & 62);

/** Both cards that could lie on `id` are home. */
function bare(home: number, id: number): boolean {
  const need = (id & 31) >> 1 || 13;
  const other = home >>> (((id >> 5) ^ 1) << 3);
  return (other & 15) >= need && ((other >>> 4) & 15) >= need;
}

/** The cards that go on these of the other colour, all the lower of their pair. */
const onto = (x: number): number => ((x | (x << 1)) >>> 2) | ((x & 1) * (3 << 24));
/** The lower of the two that could hold each of these, of the other colour. */
function holders(x: number): number {
  const low = (x | (x >>> 1)) & EVEN;
  return ((low << 2) & DECK) | (low >>> 24);
}
/** Of a colour's two suits, the cards from the first up to the first that isn't in x: adding one carries through them all. */
function climb(x: number): number {
  const even = (x & EVEN) | (EVEN << 1);
  const odd = (x & (EVEN << 1)) | EVEN;
  return (even & ~(even + 1) & EVEN) | (odd & ~(odd + 2) & (EVEN << 1) & DECK);
}
/** A colour's cards that are home. */
const homes = (home: number): number => (((1 << (2 * (home & 15))) - 1) & EVEN) | ((((1 << (2 * ((home >>> 4) & 15))) - 1) & EVEN) << 1);

export function canfieldBits(maxMoves: number, W: CanfieldScore): BitGame<CanfieldState> {
  const list = new MoveList(maxMoves);
  // Fixed for a deal.
  const talon = new Uint8Array(TALON_MAX);
  const talonAt = new Uint8Array(64);
  const reserve = new Uint8Array(13);
  // Scratch.
  const cards = new Uint8Array(TALON_MAX);
  const reachP = new Uint8Array(TALON_MAX);
  const chain = new Uint8Array(52);
  const feet = new Int32Array(COLS);

  /** The card `id` lies on, or NONE. */
  function under(p: Int32Array, q: number, id: number): number {
    const at = q + ON + (id >> 5);
    if ((p[at]! >>> id) & 1) return parentOf(id);
    return (p[at + 2]! >>> id) & 1 ? parentOf(id) | 1 : NONE;
  }

  /** `head` and all that lies on it, down to column b's new `top`, land there. */
  function land(p: Int32Array, q: number, b: number, head: number, top: number): void {
    const on = getByte(p, q + TOPS, b);
    if (on === NONE) setByte(p, q + FEET, b, head);
    else p[q + ON + 2 * (on & 1) + (head >> 5)]! |= 1 << head;
    setByte(p, q + TOPS, b, top);
  }

  /** `head` and all that lies on it leave column a. */
  function lift(p: Int32Array, q: number, a: number, head: number): void {
    const on = under(p, q, head);
    if (on === NONE) setByte(p, q + FEET, a, NONE);
    else p[q + ON + 2 * (on & 1) + (head >> 5)]! ^= 1 << head;
    setByte(p, q + TOPS, a, on);
  }

  /** The talon in draw order, into `cards`. */
  function readTalon(p: Int32Array, q: number): number {
    let n = 0;
    for (let x = p[q + TALON]!; x !== 0; x &= x - 1) cards[n++] = talon[lowBit(x)]!;
    for (let x = p[q + REST]! & 3; x !== 0; x &= x - 1) cards[n++] = talon[32 + lowBit(x)]!;
    return n;
  }

  /** Where a talon move can start, of n cards: on from here, then from the start. */
  function reach(drawn: number, n: number): number {
    if (n === 0) return 0;
    let k = 0;
    if (drawn > 0) reachP[k++] = drawn;
    for (let x = drawn + DRAW; x < n; x += DRAW) reachP[k++] = x;
    if (drawn !== n) reachP[k++] = n;
    // Those of the first pass: seen already when the draw stands on a third.
    for (let x = DRAW; x < n; x += DRAW) if (x < drawn || (x - drawn) % DRAW !== 0) reachP[k++] = x;
    return k;
  }

  /** The first column `id` can land on that isn't empty, or -1. Not `own`, the one it's in: a long one's top can hold it. */
  function room(tops: number, id: number, own = -1): number {
    for (let c = 0; c < COLS; c++) if (c !== own && sitsOn(id, (tops >>> (8 * c)) & 255)) return c;
    return -1;
  }

  function firstEmpty(tops: number): number {
    for (let c = 0; c < COLS; c++) if (((tops >>> (8 * c)) & 255) === NONE) return c;
    return -1;
  }

  function fill(p: Int32Array, q: number): number {
    const c = p[q + REST]! >>> 16 ? firstEmpty(p[q + TOPS]!) : -1;
    return c < 0 ? -1 : RT | (c << 9);
  }

  const near = new Uint8Array(TALON_MAX);
  const taken = new Uint8Array(TALON_MAX);

  /** Some card can never get home: isStuck in rules.ts, on sets of cards, a colour each. */
  function stuck(p: Int32Array, q: number): boolean {
    const black = homes(p[q + HOME]!);
    const red = homes(p[q + HOME]! >>> 8);
    const lowB = p[q + ON]!;
    const lowR = p[q + ON + 1]!;
    const highB = p[q + ON + 2]!;
    const highR = p[q + ON + 3]!;
    let feetB = 0;
    let feetR = 0;
    let openB = 0;
    let openR = 0;
    for (let c = 0; c < COLS; c++) {
      const foot = getByte(p, q + FEET, c);
      const top = getByte(p, q + TOPS, c);
      if (foot === NONE) return false;
      if (foot < 32) feetB |= 1 << foot;
      else feetR |= 1 << foot;
      if (top < 32) openB |= 1 << top;
      else openR |= 1 << top;
    }
    let left = p[q + REST]! >>> 16;
    let freedB = 0;
    let freedR = 0;
    const show = () => {
      if (left === 0) return;
      const id = reserve[left - 1]!;
      if (id < 32) freedB |= 1 << id;
      else freedR |= 1 << id;
    };
    show();
    const n = readTalon(p, q);
    const drawn = (p[q + REST]! >>> 8) & 63;
    let handB = 0;
    let handR = 0;
    const comes = (i: number) => {
      near[i] = 1;
      const id = cards[i]!;
      if (id < 32) handB |= 1 << id;
      else handR |= 1 << id;
    };
    for (let i = 0; i < n; i++) {
      near[i] = taken[i] = 0;
      if (i % DRAW === DRAW - 1 || i === n - 1 || (drawn > 0 && i >= drawn - 1 && (i + 1 - drawn) % DRAW === 0)) comes(i);
    }
    for (;;) {
      let more = false;
      const goesB = climb(black | openB | freedB | handB);
      const goesR = climb(red | openR | freedR | handR);
      const landsB = (onto(openR & EVEN) & ~lowB) | (onto((openR >>> 1) & EVEN) & ~highB);
      const landsR = (onto(openB & EVEN) & ~lowR) | (onto((openB >>> 1) & EVEN) & ~highR);
      const outB = goesB | landsB;
      const outR = goesR | landsR;
      if ((outB & feetB) | (outR & feetR)) return false;
      const nowB = openB | holders(outR & lowR) | (holders(outR & highR) << 1) | (handB & landsB) | (freedB & landsB);
      const nowR = openR | holders(outB & lowB) | (holders(outB & highB) << 1) | (handR & landsR) | (freedR & landsR);
      if (nowB !== openB || nowR !== openR) more = true;
      openB = nowB;
      openR = nowR;
      while (left > 0 && ((reserve[left - 1]! < 32 ? outB : outR) >>> (reserve[left - 1]! & 31)) & 1) {
        left--;
        show();
        more = true;
      }
      for (let i = 0, before = 0; i < n; before += taken[i++]!) {
        if (near[i] === 0 && ((i + 1 < n && taken[i + 1] === 1) || before > i % DRAW)) {
          comes(i);
          more = true;
        }
        if (near[i] === 0 || taken[i] === 1) continue;
        const id = cards[i]!;
        if (((id < 32 ? outB : outR) >>> (id & 31)) & 1) {
          taken[i] = 1;
          more = true;
        }
      }
      if (!more) return true;
    }
  }

  return {
    words: WORDS,
    keyWords: 4,

    load(s, p, q) {
      if (s.talonLen > TALON_MAX) return false;
      const lane = (c: number): number => {
        const suit = (c / 13) | 0;
        return LANE[suit * 13 + (((c % 13) - s.base + 14) % 13)]!;
      };
      p.fill(0, q, q + WORDS);
      p[q + TOPS] = p[q + FEET] = 0x3f3f3f3f;
      p[q + HOME] = packHome(s.home);
      for (let c = 0; c < COLS; c++) for (let i = 0; i < s.cols.len[c]!; i++) land(p, q, c, lane(s.cols.at(c, i)), lane(s.cols.at(c, i)));
      for (let i = 0; i < s.reserveLen; i++) reserve[i] = lane(s.reserve[i]!);
      for (let i = 0; i < s.talonLen; i++) {
        talon[i] = lane(s.talon[i]!);
        talonAt[talon[i]!] = i;
        p[q + (i < 32 ? TALON : REST)]! |= 1 << i;
      }
      p[q + REST]! |= (s.drawn << 8) | (s.reserveLen << 16);
      return true;
    },

    moves(p, q, out, at) {
      const must = fill(p, q);
      if (must >= 0) {
        out[at] = must;
        return 1;
      }
      const home = p[q + HOME]!;
      const tops = p[q + TOPS]!;
      const left = p[q + REST]! >>> 16;
      const top = left > 0 ? reserve[left - 1]! : NONE;
      if (top !== NONE) {
        if (fitsHome(home, top)) list.add(RF, 0);
        const b = room(tops, top);
        if (b >= 0) list.add(RT | (b << 9), 20);
      }
      const free = firstEmpty(tops);
      for (let a = 0; a < COLS; a++) {
        const last = (tops >>> (8 * a)) & 255;
        if (last === NONE) continue;
        if (fitsHome(home, last)) list.add(TF | (a << 3), 1);
        let n = 0;
        for (let x = last; x !== NONE; x = under(p, q, x)) chain[n++] = x;
        for (let i = n - 1; i > 0; i--) {
          if (!fitsHome(home, chain[i]!)) continue;
          const b = room(tops, chain[i - 1]!, a);
          const to = b >= 0 ? b : free;
          if (to >= 0) list.add(TH | (a << 3) | (to << 9) | (i << 11), 2);
        }
        const b = room(tops, chain[n - 1]!, a);
        if (b >= 0) list.add(TT | (a << 3) | (b << 9) | (n << 11), 30);
      }
      const k = reach((p[q + REST]! >>> 8) & 63, readTalon(p, q));
      for (let i = 0; i < k; i++) {
        const id = cards[reachP[i]! - 1]!;
        if (fitsHome(home, id)) list.add(PF | (reachP[i]! << 3), 10);
        const b = room(tops, id);
        if (b >= 0) list.add(PT | (reachP[i]! << 3) | (b << 9), 40);
        if (free >= 0) list.add(PT | (reachP[i]! << 3) | (free << 9), 50);
      }
      return list.writeTo(out, at);
    },

    play(p, q, m) {
      const from = (m >>> 3) & 63;
      const to = (m >>> 9) & 3;
      const goHome = (id: number) => (p[q + HOME]! += 1 << homeShift(id));
      switch (m & 7) {
        case TF: {
          const id = getByte(p, q + TOPS, from);
          lift(p, q, from, id);
          goHome(id);
          return;
        }
        case RF:
        case RT: {
          p[q + REST]! -= 1 << 16;
          const id = reserve[p[q + REST]! >>> 16]!;
          if ((m & 7) === RF) goHome(id);
          else land(p, q, to, id, id);
          return;
        }
        case TT:
        case TH: {
          const top = getByte(p, q + TOPS, from);
          let head = top;
          for (let i = (m >>> 11) - 1; i > 0; i--) head = under(p, q, head);
          lift(p, q, from, head);
          land(p, q, to, head, top);
          if ((m & 7) === TT) return;
          const id = getByte(p, q + TOPS, from);
          lift(p, q, from, id);
          goHome(id);
          return;
        }
        default: {
          readTalon(p, q);
          const id = cards[from - 1]!;
          const at = talonAt[id]!;
          p[q + (at < 32 ? TALON : REST)]! ^= 1 << at;
          p[q + REST] = (p[q + REST]! & ~DRAWN) | ((from - 1) << 8);
          if ((m & 7) === PF) goHome(id);
          else land(p, q, to, id, id);
        }
      }
    },

    forced(p, q) {
      const must = fill(p, q);
      if (must >= 0) return must;
      const home = p[q + HOME]!;
      const left = p[q + REST]! >>> 16;
      if (left > 0 && fitsHome(home, reserve[left - 1]!) && bare(home, reserve[left - 1]!)) return RF;
      for (let c = 0; c < COLS; c++) {
        const t = getByte(p, q + TOPS, c);
        if (t !== NONE && fitsHome(home, t) && bare(home, t)) return TF | (c << 3);
      }
      return -1;
    },

    won: (p, q) => p[q + HOME] === ALL_HOME,
    dead: stuck,
    blurs(p, q) {
      let built = 0;
      for (let i = ON; i < ON + 4; i++) built += popcount(p[q + i]!);
      if (built < ROUND - 1) return false;
      for (let c = 0; c < COLS; c++) {
        let n = 0;
        for (let x = getByte(p, q + TOPS, c); x !== NONE; x = under(p, q, x)) n++;
        if (n >= ROUND) return true;
      }
      return false;
    },
    deadLate: true,

    score(p, q) {
      const home = p[q + HOME]!;
      const left = p[q + REST]! >>> 16;
      const n = readTalon(p, q);
      let sum = W.home * (52 - homeTotal(home)) + W.reserve * left + W.talon * n;
      for (let i = 0; i < n; i++) if (fitsHome(home, cards[i]!)) sum += W.next;
      for (let i = 0; i < left; i++) if (fitsHome(home, reserve[i]!)) sum += W.under * (left - 1 - i);
      if (left > 1) {
        const id = reserve[left - 2]!;
        if (sitsOn(id, reserve[left - 1]!) || fitsHome(home, id) || room(p[q + TOPS]!, id) >= 0) sum -= W.second;
      }
      return sum;
    },

    mood(p, q, likes) {
      let sum = 0;
      for (let suit = 0; suit < 4; suit++) sum -= likes[suit]! * ((p[q + HOME]! >>> SUIT_SHIFT[suit]!) & 15);
      return sum;
    },

    key(p, q, out, at) {
      const rest = p[q + REST]!;
      const drawn = (rest >>> 8) & 63;
      // Every third card and the last can be had from anywhere: standing there is standing at the start.
      const start = drawn % DRAW === 0 || drawn === popcount(p[q + TALON]!) + popcount(rest & 3);
      // The bottom cards in any order.
      for (let c = 0; c < COLS; c++) insert(feet, 0, c, getByte(p, q + FEET, c));
      out[at] = p[q + HOME]!;
      out[at + 1] = p[q + TALON]!;
      out[at + 2] = start ? rest & ~DRAWN : rest;
      out[at + 3] = feet[0]! | (feet[1]! << 8) | (feet[2]! << 16) | (feet[3]! << 24);
    },
  };
}
