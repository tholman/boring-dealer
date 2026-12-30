// Yukon packed. A group carries unrelated cards along, but every card still
// sits either where it was dealt or, once moved, on one of its two possible
// parents (a king: at the bottom of a column). So a card is two bits:
//
//   00 on the card it was dealt on   01 on its lower parent, or a moved king
//   10 on its upper parent           11 home
//
// and those 104 bits, four integers, are the whole key. Which cards are face
// down follows: a card dealt on a face-down card reads 00 only until it first
// leaves, because leaving turns that card over. Put back there it reads as on
// a parent; put back on a card dealt face up it reads 00 again, as if it had
// never moved. Columns trade places freely: nothing here says which is which.
//
// Words: LOW, the first bit of each card, black and red lanes | HIGH, the
// second | UP, cards turned up (home ones too) | TOP, the column tops | the
// top card of each column, a byte each. All after HIGH is outside the key: it
// follows from it, or only keeps columns in their places so that moves come
// out in the Game's order.

import type { YukonScore, YukonState } from './rules.ts';
import type { BitGame } from '../../bit-game.ts';
import { LANE, NONE, parentOf, sitsOn } from '../../bits/lanes.ts';
import { getByte, highBit, insert, lowBit, popcount, setByte } from '../../bits/words.ts';

const LOW = 0;
const HIGH = 2;
const UP = 4;
const TOP = 6;
const TOPS = 8;
const WORDS = 10;
const COLS = 7;

/** A whole lane, its kings, and the lower suit of each rank. */
const ALL = 0x3ffffff;
const KINGS = 0x3000000;
const EVEN = 0x1555555;

// The Game's moves: kind | from << 2 | to << 5 | count << 8.
const T2F = 0;
const T2T = 1;
const F2T = 2;

// While they are sorted, moves are (priority + BIAS) << 12 | from << 9 |
// (63 - count) << 3 | to: plain number order is the Game's order. No group
// has 62 cards, so a count of 63 marks a move home, first of its column, and
// 62 one back from there.
const BIAS = 64;
const HOMEWARD = BIAS << 12;

/** 0..3, as SUITS. */
const suitOf = (id: number): number => (id < 32 ? (id & 1 ? 3 : 0) : id & 1 ? 2 : 1);
/** Both suits of every rank with a bit in x, one rank down: what can sit on x. */
const childrenOf = (x: number): number => (((x | (x >>> 1)) & EVEN) * 3) >>> 2;
/** Face up in a column, or on top of a foundation. */
const shown = (up: number, home: number): number => (up & ~home) | (home & ~(home >>> 2));
/** The other suit of the colour, for each. */
const twins = (x: number): number => ((x & EVEN) << 1) | ((x >>> 1) & EVEN);
/** Next on their foundations, given the cards of that colour that are home. */
const nextHome = (home: number): number => ((home << 2) | 3) & ~home & ALL;
/** Nothing is left to land on these, given the cards of the other colour that are home (SuitFoundations.bare). */
const bare = (home: number): number => ((home & (home >>> 1) & EVEN) * 12) | 3;

/** Their partner suit is home up to two ranks lower, given the cards of their colour that are home. */
const partnered = (home: number): number => ((home & EVEN) << 5) | ((home & ~EVEN) << 3) | 15;

export function yukonBits(proofs: boolean, W: YukonScore): BitGame<YukonState> {
  // Fixed for a deal.
  const under = new Uint8Array(4 * 64); // [two bits << 6 | id]: the card it sits on
  const above = new Uint8Array(64); // the card dealt on it
  const back = new Uint8Array(64); // the face-up card it was dealt on: landing there again undoes its first move
  const depth = new Uint8Array(64); // face-down cards it was dealt on, for the lowest cards that hide any
  const seqLow = new Int32Array(2); // dealt in sequence on their lower parent
  const seqHigh = new Int32Array(2);
  const bottom = new Int32Array(2); // dealt at the bottom of a column
  // Scratch.
  const colOf = new Uint8Array(64).fill(NONE); // column of each top, only while moves() runs
  // Only for dead().
  const on = new Uint8Array(64); // the card it sits on
  const column = new Uint8Array(64);
  const height = new Uint8Array(64); // cards above it
  const gone = new Int32Array(2 * COLS); // by column, the heights of cards that can leave

  /** The card `id` sits on. */
  const below = (p: Int32Array, q: number, id: number): number => {
    const w = q + (id >> 5);
    return under[(((p[w]! >>> id) & 1) << 6) | (((p[w + HIGH]! >>> id) & 1) << 7) | id]!;
  };

  /** `id` is column c's top now; it turns over if it was face down. */
  function expose(p: Int32Array, q: number, c: number, id: number): void {
    setByte(p, q + TOPS, c, id);
    if (id === NONE) return;
    p[q + TOP + (id >> 5)]! |= 1 << id;
    p[q + UP + (id >> 5)]! |= 1 << id;
  }

  /** Some face-up card under `head` can go on `top`, the top of their column. */
  function parts(p: Int32Array, q: number, head: number, top: number): boolean {
    for (let x = below(p, q, head); x !== NONE && (p[q + UP + (x >> 5)]! >>> x) & 1; x = below(p, q, x)) if (sitsOn(x, top)) return true;
    return false;
  }

  /** As the Game's dead(), a set of cards at a time. */
  function dead(p: Int32Array, q: number): boolean {
    const home0 = p[q + LOW]! & p[q + HIGH]!;
    const home1 = p[q + LOW + 1]! & p[q + HIGH + 1]!;
    let empty = false; // some column can get empty
    let bottom0 = 0;
    let bottom1 = 0;
    gone.fill(0);
    for (let c = 0; c < COLS; c++) {
      let id = getByte(p, q + TOPS, c);
      if (id === NONE) empty = true;
      for (let h = 0; id !== NONE; h++) {
        const under = below(p, q, id);
        on[id] = under;
        column[id] = c;
        height[id] = h;
        if (under === NONE) {
          if (id < 32) bottom0 |= 1 << id;
          else bottom1 |= 1 << id;
        }
        id = under;
      }
    }
    let open0 = p[q + TOP]!; // can be the top of a column
    let open1 = p[q + TOP + 1]!;
    let up0 = p[q + UP]! & ~home0; // on the table, face up now or later
    let up1 = p[q + UP + 1]! & ~home1;
    let left0 = 0; // on the table, and can leave the card it is on
    let left1 = 0;
    let back0 = 0; // home, and can come back
    let back1 = 0;
    let homed0 = home0; // home, or can get there
    let homed1 = home1;
    for (;;) {
      const go0 = nextHome(homed0) & open0 & ~home0;
      const go1 = nextHome(homed1) & open1 & ~home1;
      homed0 |= go0;
      homed1 |= go1;
      if ((homed0 & homed1) === ALL) return false;
      const can0 = childrenOf(open1) | (empty ? KINGS & ~bottom0 : 0);
      const can1 = childrenOf(open0) | (empty ? KINGS & ~bottom1 : 0);
      const stay0 = home0 & ~back0;
      const stay1 = home1 & ~back1;
      const ret0 = can0 & stay0 & ~(stay0 >>> 2);
      const ret1 = can1 & stay1 & ~(stay1 >>> 2);
      back0 |= ret0;
      back1 |= ret1;
      let more = (go0 | go1 | ret0 | ret1) !== 0;
      for (let lane = 0; lane < 2; lane++) {
        const go = lane === 0 ? go0 & ~left0 : go1 & ~left1;
        const open = lane === 0 ? open1 : open0;
        for (let x = go | (lane === 0 ? can0 & up0 & ~left0 : can1 & up1 & ~left1); x !== 0; x &= x - 1) {
          const bit = x & -x;
          const id = (lane << 5) | lowBit(x);
          const c = column[id]!;
          const h = height[id]!;
          if ((go & bit) === 0 && (bit & KINGS) === 0) {
            let lands = false;
            for (let v = parentOf(id), end = v + 2; v < end; v++) {
              if (((open >>> v) & 1) === 0 || v === on[id]) continue;
              // Not home, higher in the same column: it would come along, unless something between them can go first.
              const apart = (((lane === 0 ? home1 : home0) >>> v) & 1) === 1 || column[v] !== c || height[v]! > h;
              if (apart || leaves(c, height[v]!, h)) lands = true;
            }
            if (!lands) continue;
          }
          more = true;
          if (lane === 0) left0 |= bit;
          else left1 |= bit;
          gone[2 * c + (h >> 5)]! |= 1 << h;
          const under = on[id]!;
          if (under === NONE) empty = true;
          else if (under < 32) {
            open0 |= 1 << under;
            up0 |= 1 << under;
          } else {
            open1 |= 1 << under;
            up1 |= 1 << under;
          }
        }
      }
      open0 |= ret0;
      open1 |= ret1;
      if (!more) return true;
    }
  }

  /** A card of column c with a height in from..to-1 can leave. */
  function leaves(c: number, from: number, to: number): boolean {
    for (let h = from; h < to; h++) if ((gone[2 * c + (h >> 5)]! >>> h) & 1) return true;
    return false;
  }

  return {
    words: WORDS,
    keyWords: 4,

    load(s, p, q) {
      p.fill(0, q, q + WORDS);
      p[q + TOPS] = p[q + TOPS + 1] = 0x3f3f3f3f;
      above.fill(NONE);
      back.fill(255);
      depth.fill(0);
      seqLow.fill(0);
      seqHigh.fill(0);
      bottom.fill(0);
      p[q + LOW] = p[q + LOW + 1] = p[q + HIGH] = p[q + HIGH + 1] = ALL; // home, unless found on the table
      for (let id = 0; id < 64; id++) {
        const king = (id & 31) >= 24;
        under[64 | id] = king ? NONE : parentOf(id);
        under[128 | id] = king ? NONE : parentOf(id) | 1;
      }
      for (let c = 0; c < COLS; c++) {
        const down = s.cols.down[c]!;
        let on = NONE;
        for (let i = 0, len = s.cols.len[c]!; i < len; i++) {
          const id = LANE[s.cols.at(c, i)]!;
          const lane = id >> 5;
          const bit = 1 << id;
          p[q + LOW + lane]! ^= bit;
          p[q + HIGH + lane]! ^= bit;
          under[id] = on;
          if (on === NONE) bottom[lane]! |= bit;
          else above[on] = id;
          if (i > 0 && i <= down) depth[id] = i;
          if (i > down) {
            back[id] = on;
            if (on === parentOf(id)) seqLow[lane]! |= bit;
            if (on === (parentOf(id) | 1)) seqHigh[lane]! |= bit;
          }
          if (i >= down) p[q + UP + lane]! |= bit;
          on = id;
        }
        if (on !== NONE) expose(p, q, c, on);
      }
      return true;
    },

    moves(p, q, out, at) {
      let n = at;
      const low0 = p[q + LOW]!;
      const low1 = p[q + LOW + 1]!;
      const high0 = p[q + HIGH]!;
      const high1 = p[q + HIGH + 1]!;
      const top0 = p[q + TOP]!;
      const top1 = p[q + TOP + 1]!;
      const next0 = nextHome(low0 & high0);
      const next1 = nextHome(low1 & high1);
      // No longer where they were dealt; NONE counts, so a climb never takes it.
      const left0 = low0 | high0;
      const left1 = low1 | high1 | (1 << NONE);
      // On the lower parent, or the upper, however they got there.
      const onLow0 = (low0 & ~high0) | (~left0 & seqLow[0]!);
      const onLow1 = (low1 & ~high1) | (~left1 & seqLow[1]!);
      const onHigh0 = (high0 & ~low0) | (~left0 & seqHigh[0]!);
      const onHigh1 = (high1 & ~low1) | (~left1 & seqHigh[1]!);
      // Cards that head a move: face up, with a parent on top of a column. Without
      // proofs, a sequence only splits when the card under the split can go home.
      let heads0 = childrenOf(top1) & p[q + UP]! & ~(low0 & high0);
      let heads1 = childrenOf(top0) & p[q + UP + 1]! & ~(low1 & high1);
      const stuck0 = (onLow0 & ~childrenOf(next1 & EVEN)) | (onHigh0 & ~childrenOf(next1 & ~EVEN));
      const stuck1 = (onLow1 & ~childrenOf(next0 & EVEN)) | (onHigh1 & ~childrenOf(next0 & ~EVEN));
      if (!proofs) {
        heads0 &= ~stuck0;
        heads1 &= ~stuck1;
      }
      // With them, only when it could be of use: splits() in rules.ts. This is its first half.
      const alone0 = proofs ? stuck0 & ~twins(shown(p[q + UP]!, low0 & high0)) : 0;
      const alone1 = proofs ? stuck1 & ~twins(shown(p[q + UP + 1]!, low1 & high1)) : 0;

      let firstEmpty = -1;
      for (let c = COLS - 1; c >= 0; c--) {
        const t = getByte(p, q + TOPS, c);
        if (t === NONE) firstEmpty = c;
        else {
          colOf[t] = c;
          if ((t < 32 ? next0 : next1) & (1 << t)) insert(out, at, n++, HOMEWARD | (c << 9));
        }
      }
      if (firstEmpty >= 0) {
        // Kings not at the bottom of a column: never moved, and not dealt there.
        heads0 |= KINGS & p[q + UP]! & ~(left0 | bottom[0]!);
        heads1 |= KINGS & p[q + UP + 1]! & ~(left1 | bottom[1]!);
      }

      for (let lane = 0; lane < 2; lane++) {
        for (let heads = lane === 0 ? heads0 : heads1; heads !== 0; heads &= heads - 1) {
          const head = (lane << 5) | lowBit(heads);
          const bit = 1 << head;
          // Climb to the top of its column, counting.
          let x = head;
          let count = 1;
          while (colOf[x] === NONE) {
            const j = above[x]!;
            if ((((j < 32 ? left0 : left1) >>> j) & 1) === 0) x = j;
            else {
              // The one of x's two children that moved onto x.
              const kid = (((x >> 5) ^ 1) << 5) | ((x & 30) - 2);
              const on = kid < 32 ? (x & 1 ? high0 & ~low0 : low0 & ~high0) : x & 1 ? high1 & ~low1 : low1 & ~high1;
              x = kid | ((on >>> (kid | 1)) & 1);
            }
            count++;
          }
          if ((lane === 0 ? alone0 : alone1) & bit && !parts(p, q, head, x)) continue;
          const a = colOf[x]!;
          const m = (a << 9) | ((63 - count) << 3);
          const dealt = (((lane === 0 ? left0 : left1) >>> head) & 1) === 0;
          const reveals = dealt && depth[head]! > 0;
          if (bit & KINGS) {
            insert(out, at, n++, (((reveals ? 12 : 40) + BIAS) << 12) | m | firstEmpty);
            continue;
          }
          const inSeq = ((lane === 0 ? onLow0 | onHigh0 : onLow1 | onHigh1) & bit) !== 0;
          const rate = reveals ? 10 - depth[head]! : dealt && bottom[lane]! & bit ? 15 : (lane === 0 ? stuck0 : stuck1) & bit ? 45 : inSeq ? 5 : 30;
          const parent = parentOf(head);
          const b = colOf[parent]!;
          const c = colOf[parent | 1]!;
          if (b !== NONE && b !== a) insert(out, at, n++, ((rate + BIAS) << 12) | m | b);
          if (c !== NONE && c !== a) insert(out, at, n++, ((rate + BIAS) << 12) | m | c);
        }
      }

      if (proofs) {
        const home0 = low0 & high0;
        const home1 = low1 & high1;
        const kings = firstEmpty >= 0 ? KINGS : 0;
        // Back from the foundations: the top ones, but not to be sent straight home again.
        const back0 = home0 & ~(home0 >>> 2) & (childrenOf(top1) | kings) & ~(bare(home1) & partnered(home0));
        const back1 = home1 & ~(home1 >>> 2) & (childrenOf(top0) | kings) & ~(bare(home0) & partnered(home1));
        for (let lane = 0; lane < 2; lane++) {
          for (let x = lane === 0 ? back0 : back1; x !== 0; x &= x - 1) {
            const id = (lane << 5) | lowBit(x);
            const m = ((60 + BIAS) << 12) | (suitOf(id) << 9) | (1 << 3);
            if ((x & -x) & KINGS) {
              insert(out, at, n++, m | firstEmpty);
              continue;
            }
            const b = colOf[parentOf(id)]!;
            const c = colOf[parentOf(id) | 1]!;
            if (b !== NONE) insert(out, at, n++, m | b);
            if (c !== NONE) insert(out, at, n++, m | c);
          }
        }
      }

      for (let x = top0; x !== 0; x &= x - 1) colOf[lowBit(x)] = NONE;
      for (let x = top1; x !== 0; x &= x - 1) colOf[32 | lowBit(x)] = NONE;
      for (let i = at; i < n; i++) {
        const x = out[i]!;
        const from = ((x >>> 9) & 7) << 2;
        const count = 63 - ((x >>> 3) & 63);
        if (proofs && count === 62) out[i] = F2T | from | ((x & 7) << 5) | (1 << 8);
        else out[i] = count === 63 ? T2F | from | (1 << 8) : T2T | from | ((x & 7) << 5) | (count << 8);
      }
      return n - at;
    },

    play(p, q, m) {
      const from = (m >>> 2) & 7;
      if (proofs && (m & 3) === F2T) {
        const lane = from === 1 || from === 2 ? 1 : 0;
        const w = q + lane;
        const id = (lane << 5) | highBit(p[w + LOW]! & p[w + HIGH]! & (from >= 2 ? ~EVEN : EVEN));
        const to = (m >>> 5) & 7;
        const on = getByte(p, q + TOPS, to);
        p[w + LOW]! &= ~(1 << id);
        p[w + HIGH]! &= ~(1 << id);
        if (on === NONE) p[w + LOW]! |= (1 << id) & ~bottom[lane]!; // a king dealt at a bottom is back where it was
        else {
          if (on !== back[id]) p[w + (on & 1 ? HIGH : LOW)]! |= 1 << id;
          p[q + TOP + (on >> 5)]! ^= 1 << on;
        }
        expose(p, q, to, id);
        return;
      }
      const top = getByte(p, q + TOPS, from);
      if ((m & 3) === T2F) {
        const w = q + (top >> 5);
        const on = below(p, q, top);
        p[w + LOW]! |= 1 << top;
        p[w + HIGH]! |= 1 << top;
        p[w + TOP]! ^= 1 << top;
        expose(p, q, from, on);
        return;
      }
      const to = (m >>> 5) & 7;
      const on = getByte(p, q + TOPS, to);
      // The head is one of the two cards that fit the target: only when both
      // are face up (or it is a king) does it take a walk down to tell.
      const kid = on === NONE ? 0 : (((on >> 5) ^ 1) << 5) | ((on & 30) - 2);
      const v = q + (kid >> 5);
      const up = on === NONE ? 3 : ((p[v + UP]! & ~(p[v + LOW]! & p[v + HIGH]!)) >>> kid) & 3;
      let head = kid | (up >> 1);
      if (up === 3) {
        head = top;
        for (let i = m >>> 8; i > 1; i--) head = below(p, q, head);
      }
      expose(p, q, from, below(p, q, head));
      const w = q + (head >> 5);
      const bit = 1 << head;
      p[w + LOW]! &= ~bit;
      p[w + HIGH]! &= ~bit;
      if (on === NONE) p[w + LOW]! |= bit;
      else {
        if (on !== back[head]) p[w + (on & 1 ? HIGH : LOW)]! |= bit;
        p[q + TOP + (on >> 5)]! ^= 1 << on;
      }
      setByte(p, q + TOPS, to, top);
    },

    forced(p, q) {
      const home0 = p[q + LOW]! & p[q + HIGH]!;
      const home1 = p[q + LOW + 1]! & p[q + HIGH + 1]!;
      let go0 = p[q + TOP]! & nextHome(home0) & bare(home1);
      let go1 = p[q + TOP + 1]! & nextHome(home1) & bare(home0);
      if (proofs) {
        go0 &= partnered(home0);
        go1 &= partnered(home1);
      }
      if ((go0 | go1) === 0) return -1;
      for (let c = 0; ; c++) {
        const t = getByte(p, q + TOPS, c);
        if (t !== NONE && (t < 32 ? go0 : go1) & (1 << t)) return T2F | (c << 2) | (1 << 8);
      }
    },

    won: (p, q) => (p[q + LOW]! & p[q + LOW + 1]! & p[q + HIGH]! & p[q + HIGH + 1]!) === ALL,

    ...(!proofs && {
      score(p: Int32Array, q: number): number {
        let sum = 0;
        for (let w = 0; w < 2; w++) {
          const low = p[q + LOW + w]!;
          const high = p[q + HIGH + w]!;
          const table = ALL & ~(low & high);
          const left = low | high;
          const down = table & ~p[q + UP + w]!;
          sum += W.down * popcount(down);
          for (let x = down; x !== 0; x &= x - 1) sum += W.under * depth[(w << 5) | lowBit(x)]!;
          sum -= W.pair * popcount(table & (((low ^ high) & ~KINGS) | (~left & (seqLow[w]! | seqHigh[w]!))));
          sum -= W.king * popcount(table & KINGS & (left | bottom[w]!));
        }
        return sum;
      },
      mood(p: Int32Array, q: number, likes: Int32Array): number {
        const black = p[q + LOW]! & p[q + HIGH]!;
        const red = p[q + LOW + 1]! & p[q + HIGH + 1]!;
        const home = [black & EVEN, red & EVEN, red & ~EVEN & ALL, black & ~EVEN & ALL]; // by suit
        return -home.reduce((sum, x, suit) => sum + popcount(x) * likes[suit]!, 0);
      },
    }),

    key(p, q, out, at) {
      out[at] = p[q + LOW]!;
      out[at + 1] = p[q + LOW + 1]!;
      out[at + 2] = p[q + HIGH]!;
      out[at + 3] = p[q + HIGH + 1]!;
    },

    dead,
    deadLate: true,
  };
}
