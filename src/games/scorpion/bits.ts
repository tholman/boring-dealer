// Scorpion packed. A card has one possible parent, the next card up in its
// suit, so it is either where it was dealt or on that parent (a king: at the
// bottom of a column): one "moved" bit. A card on its parent never leaves it,
// so the bits only ever go up. Which cards are face down follows from them: a
// face-down card turns over when the card dealt on it moves.
//
// Two things don't follow from the bits. The stock's cards land on whatever
// is on top of columns 1-3, so each keeps the card it landed on until it
// moves. And until that deal, columns 1-3 aren't interchangeable, so each
// says which moved king it holds. The same 18 bits serve both, one before the
// deal and one after it. 75 bits in all: a key is three integers.
//
// Words: MOVED, two suits to a word, with the graduated suits above them (a
// graduated suit reads as all moved), and in the second whether the stock is
// still to come | SPOTS, 6 bits each for columns 1-3 or the stock's cards |
// UP, cards turned up | the top card of each column, a byte each. All after SPOTS is outside the key.
//
// dead() is locked() in rules.ts. What a card waits for is worked out once, on a
// walk down the columns; then it goes round the cards still waiting.

import type { ScorpionState } from './rules.ts';
import type { BitGame } from '../../bit-game.ts';
import { NONE } from '../../bits/lanes.ts';
import { getByte, insert, lowBit, setByte } from '../../bits/words.ts';

const MOVED = 0;
const SPOTS = 2;
const UP = 3;
const TOPS = 5;
const WORDS = 7;
const COLS = 7;

// A card's id is word << 5 | bit, 13 bits a suit: S and H in the first word,
// D and C in the second. Its parent's id is one more.
const idOf = (card: number): number => (card < 26 ? card : card + 6);
const KINGS = (1 << 12) | (1 << 25);
const ACES = 1 | (1 << 13);
const SUIT = 0x1fff;
const isKing = (id: number): boolean => ((KINGS >>> id) & 1) === 1;
const isAce = (id: number): boolean => ((ACES >>> id) & 1) === 1;
/** The shift of its suit within its word: 0 or 13. */
const suitShift = (id: number): number => ((id & 31) >= 13 ? 13 : 0);
/** Graduated: these bits of its word, for the suits at shifts 0 and 13. */
const GONE = 26;
const goneBit = (shift: number): number => 1 << (GONE + (shift & 1));
const BOTH_GONE = 3 << GONE;
/** The stock is still to come: this bit of the second word. */
const STOCK = 1 << 28;

/** The card that can sit on each: one less. An ace's is a bit that is never set. */
const CHILD = Uint8Array.from({ length: 64 }, (_, id) => (isAce(id) ? id | 31 : id - 1));

/** In `under`: a stock card, on the card its spot names. */
const LANDED = 64;

// The Game's moves: kind | from << 2 | to << 5 | count << 8, or just DEAL.
const DEAL = 1;
// While they are sorted, moves are (priority + BIAS) << 12 | from << 9 |
// (63 - count) << 3 | to: plain number order is the Game's order.
const BIAS = 64;

export function scorpionBits(): BitGame<ScorpionState> {
  // Fixed for a deal.
  const under = new Uint8Array(64); // the card it was dealt on, or LANDED + k
  const above = new Uint8Array(64); // the card dealt on it
  const depth = new Uint8Array(64); // face-down cards it was dealt on, for the lowest cards that hide any
  const sat = new Int32Array(2); // dealt on their parents
  const stock = new Uint8Array(3); // in dealing order
  let stockLen = 0;
  // Scratch.
  const heads = new Uint8Array(COLS + 4);
  const dests = new Uint8Array(COLS + 4);
  const colOf = new Uint8Array(64).fill(NONE); // column of each top, only while moves() runs
  // Scratch for locked().
  const line = new Uint8Array(52); // the cards of all columns, each from its top down
  const at = new Uint8Array(65); // where each card is in it, 255 for not on the table
  const last = new Uint8Array(64); // 1: on top of its column
  const goes = new Uint8Array(65); // can leave where it lies

  const hasMoved = (p: Int32Array, q: number, id: number): boolean => ((p[q + (id >> 5)]! >>> id) & 1) === 1;
  const spot = (p: Int32Array, q: number, k: number): number => (p[q + SPOTS]! >>> (6 * k)) & 63;

  /** The card `id` sits on. */
  function below(p: Int32Array, q: number, id: number): number {
    if (hasMoved(p, q, id)) return isKing(id) ? NONE : id + 1;
    const u = under[id]!;
    return u < LANDED ? u : spot(p, q, u - LANDED);
  }

  /** The stock card that landed on `id`; there must be one. */
  function landedOn(p: Int32Array, q: number, id: number): number {
    let k = 0;
    while (hasMoved(p, q, stock[k]!) || spot(p, q, k) !== id) k++;
    return stock[k]!;
  }

  /** What `id` sat on, now that it leaves; a stock card forgets where it landed. */
  function lift(p: Int32Array, q: number, id: number): number {
    const on = below(p, q, id);
    if (under[id]! >= LANDED) p[q + SPOTS]! &= ~(63 << (6 * (under[id]! - LANDED)));
    return on;
  }

  /** `id` is column c's top now; it turns over if it was face down. */
  function expose(p: Int32Array, q: number, c: number, id: number): void {
    setByte(p, q + TOPS, c, id);
    if (id !== NONE) p[q + UP + (id >> 5)]! |= 1 << id;
  }

  /** Graduates the complete K..A runs at the top of column c. */
  function graduate(p: Int32Array, q: number, c: number): void {
    for (;;) {
      const ace = getByte(p, q + TOPS, c);
      if (ace === NONE || !isAce(ace)) return;
      const w = ace >> 5;
      const shift = suitShift(ace);
      const sits = ((p[q + w]! | sat[w]!) >>> shift) & (SUIT >> 1); // all but the king
      if (sits !== SUIT >> 1 || ((p[q + UP + w]! >>> shift) & SUIT) !== SUIT) return;
      const on = lift(p, q, ace + 12);
      p[q + w]! |= (SUIT << shift) | goneBit(shift);
      if (c < 3 && p[q + 1]! & STOCK) p[q + SPOTS]! &= ~(63 << (6 * c));
      expose(p, q, c, on);
    }
  }

  /** rules.ts says what it asks. */
  function locked(p: Int32Array, q: number): boolean {
    at.fill(255);
    goes.fill(0);
    let n = 0;
    let empty = false;
    for (let c = 0; c < COLS; c++) {
      let x = getByte(p, q + TOPS, c);
      if (x === NONE) empty = true;
      for (let first = 1; x !== NONE; x = below(p, q, x), first = 0) {
        line[n] = x;
        last[x] = first;
        at[x] = n++;
      }
    }
    const isUp = (x: number) => (p[q + UP + (x >> 5)]! >>> x) & 1;
    const seated = (x: number) => !isKing(x) && at[x + 1] === at[x]! + 1 && !last[x + 1];
    const clear = (x: number) => last[x] === 1 || goes[line[at[x]! - 1]!] === 1;
    const canGo = (x: number): boolean => {
      const i = at[x]!;
      if (!isUp(x) && !clear(x)) return false;
      if (isKing(x)) {
        if (empty) return true;
        for (let y = x - 12; y < x; y++) if (at[y] !== 255 && !goes[y] && !seated(y)) return false;
        return true;
      }
      const j = at[x + 1]!;
      if (j === 255) return true;
      if (!clear(x + 1)) return false;
      if (j > i) return true;
      // Over it in its column, or in an earlier one?
      let carried = false;
      for (let k = i; k > j; k--) {
        if (last[line[k]!]) return true;
        if (goes[line[k - 1]!]) carried = true;
      }
      return carried;
    };
    for (let more = true; more; ) {
      more = false;
      for (let i = 0; i < n; i++) {
        const x = line[i]!;
        if (goes[x] || seated(x) || !canGo(x)) continue;
        goes[x] = 1;
        if (below(p, q, x) === NONE) empty = true;
        more = true;
      }
    }
    for (let i = 0; i < n; i++) {
      const x = line[i]!;
      if ((!isKing(x) && !goes[x] && !seated(x)) || (!isUp(x) && !clear(x))) return true;
    }
    return false;
  }

  function deal(p: Int32Array, q: number): void {
    p[q + 1]! ^= STOCK;
    p[q + SPOTS] = 0;
    for (let k = 0; k < stockLen; k++) {
      const id = stock[k]!;
      const on = getByte(p, q + TOPS, k);
      if (on === (isKing(id) ? NONE : id + 1)) p[q + (id >> 5)]! |= 1 << id;
      else p[q + SPOTS]! |= on << (6 * k);
      expose(p, q, k, id);
    }
    for (let k = 0; k < stockLen; k++) graduate(p, q, k);
  }

  return {
    words: WORDS,
    keyWords: 3,

    load(s, p, q) {
      if (s.stockLen > 3) return false; // more than one deal to come
      p.fill(0, q, q + WORDS);
      p[q + TOPS] = 0x3f3f3f3f;
      p[q + TOPS + 1] = 0x003f3f3f;
      under.fill(NONE);
      above.fill(NONE);
      depth.fill(0);
      sat.fill(0);
      let gone = 0b1111; // suits not found on the table or in the stock
      stockLen = s.stockLen;
      for (let k = 0; k < stockLen; k++) {
        const card = s.stock[stockLen - 1 - k]!;
        stock[k] = idOf(card);
        under[stock[k]!] = LANDED + k;
        gone &= ~(1 << ((card / 13) | 0));
      }
      for (let c = 0; c < COLS; c++) {
        const down = s.cols.down[c]!;
        let on = NONE;
        for (let i = 0, len = s.cols.len[c]!; i < len; i++) {
          const card = s.cols.at(c, i);
          const id = idOf(card);
          gone &= ~(1 << ((card / 13) | 0));
          under[id] = on;
          if (on !== NONE) above[on] = id;
          if (on === id + 1 && !isKing(id)) sat[id >> 5]! |= 1 << id;
          if (i > 0 && i <= down) depth[id] = i;
          if (i >= down) p[q + UP + (id >> 5)]! |= 1 << id;
          on = id;
        }
        setByte(p, q + TOPS, c, on);
      }
      for (let suit = 0; suit < 4; suit++) {
        if ((gone >> suit) & 1) p[q + (suit >> 1)]! |= (SUIT << (13 * (suit & 1))) | goneBit(suit & 1);
      }
      if (stockLen > 0) p[q + 1]! |= STOCK;
      return true;
    },

    moves(p, q, out, at) {
      let n = at;
      const moved0 = p[q + MOVED]!;
      const moved1 = p[q + MOVED + 1]!;
      const up0 = p[q + UP]!;
      const up1 = p[q + UP + 1]!;
      // The cards that head a move, and where to: the child of each top, kings to the first empty column.
      let firstEmpty = -1;
      let k = 0;
      for (let c = COLS - 1; c >= 0; c--) {
        const t = getByte(p, q + TOPS, c);
        if (t === NONE) {
          firstEmpty = c;
          continue;
        }
        colOf[t] = c;
        const kid = CHILD[t]!;
        if (((kid < 32 ? up0 : up1) >>> kid) & 1) {
          heads[k] = kid;
          dests[k++] = c;
        }
      }
      const tops = k;
      if (firstEmpty >= 0) {
        for (let w = 0; w < 2; w++) {
          for (let kings = KINGS & p[q + UP + w]! & ~p[q + w]!; kings !== 0; kings &= kings - 1) {
            const king = (w << 5) | lowBit(kings);
            if (below(p, q, king) === NONE) continue;
            heads[k] = king;
            dests[k++] = firstEmpty;
          }
        }
      }

      for (let i = 0; i < k; i++) {
        const head = heads[i]!;
        // Climb to the top of its column, counting.
        let x = head;
        let count = 1;
        while (colOf[x] === NONE) {
          const j = above[x]!;
          const kid = CHILD[x]!;
          if (j !== NONE && (((j < 32 ? moved0 : moved1) >>> j) & 1) === 0) x = j;
          else if (((kid < 32 ? moved0 : moved1) >>> kid) & 1) x = kid;
          else x = landedOn(p, q, x);
          count++;
        }
        const a = colOf[x]!;
        const b = dests[i]!;
        if (a === b) continue;
        // A card with a move to make has never moved: it is where it was dealt.
        const down = depth[head]!;
        const rate = i >= tops ? (down > 0 ? 12 : 40) : down > 0 ? 10 - down : below(p, q, head) === NONE ? 15 : 30;
        insert(out, at, n++, ((rate + BIAS) << 12) | (a << 9) | ((63 - count) << 3) | b);
      }

      for (let c = 0; c < COLS; c++) colOf[getByte(p, q + TOPS, c)] = NONE;
      for (let i = at; i < n; i++) {
        const x = out[i]!;
        out[i] = (((x >>> 9) & 7) << 2) | ((x & 7) << 5) | ((63 - ((x >>> 3) & 63)) << 8);
      }
      if (moved1 & STOCK) out[n++] = DEAL;
      return n - at;
    },

    play(p, q, m) {
      if (m === DEAL) return deal(p, q);
      const from = (m >>> 2) & 7;
      const to = (m >>> 5) & 7;
      const top = getByte(p, q + TOPS, from);
      const on = getByte(p, q + TOPS, to);
      let head = on - 1;
      if (on === NONE) {
        head = top;
        for (let i = m >>> 8; i > 1; i--) head = below(p, q, head);
        if (to < 3 && p[q + 1]! & STOCK) p[q + SPOTS]! |= (((head >> 5) << 1) + (suitShift(head) & 1) + 1) << (6 * to);
      }
      const left = lift(p, q, head);
      p[q + (head >> 5)]! |= 1 << head;
      expose(p, q, from, left);
      setByte(p, q + TOPS, to, top);
      if (left !== NONE && isAce(left)) graduate(p, q, from);
      if (isAce(top)) graduate(p, q, to);
    },

    won: (p, q) => (p[q]! & p[q + 1]! & BOTH_GONE) === BOTH_GONE,

    dead: locked,

    key(p, q, out, at) {
      out[at] = p[q + MOVED]!;
      out[at + 1] = p[q + MOVED + 1]!;
      out[at + 2] = p[q + SPOTS]!;
    },
  };
}
