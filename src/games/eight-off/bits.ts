// Eight Off packed. A card that has moved is home, in a cell, or on the next
// card of its suit (a King: at the foot of a column): there is nowhere else. So
// call a card settled if it was dealt right there, and all a column needs is how
// high its highest unsettled card lies: from that card up, every card is on its
// own place. The key is four integers.
//
// Words: per column, its dealt cards up to the highest unsettled one still there
// (4 bits each) | cards in cells (S and H, then D and C, 16 bits a suit) | home
// counts, 4 bits a suit | the top card of each column, a byte each | the card in
// each cell, a byte each. The last two are not in the key: they keep columns and
// cells in their places, so moves come out in the Game's order.
//
// The run on top of a column starts at that unsettled card, or at the King when
// there is none, so its length is a subtraction: nothing ever walks a column.

import type { BitGame } from '../../bit-game.ts';
import { getByte, lowBit, popcount, setByte } from '../../bits/words.ts';
import { NO_CARD, RANK } from '../../cards/cards.ts';
import { MoveList } from '../../math/order.ts';
import type { EightOffState } from './rules.ts';

const LEFT = 0;
const CELL = 1;
const HOME = 3;
const TOPS = 4;
const AT = 6;
const WORDS = 8;

// Card ids: suit << 4 | rank - 1, so the next card of the suit is one more.
const NONE = 63;
const KING = 12;
const idOf = (card: number) => (((card / 13) | 0) << 4) | (card % 13);
const ALL_HOME = 0xdddd;
const fits = (home: number, id: number): boolean => ((home >>> ((id >> 4) * 4)) & 15) === (id & 15);

const COLS = 8;
const CELLS = 8;
const T2F = 0;
const C2F = 1;
const T2T = 2;
const C2T = 3;
const T2C = 4;

export function eightOffBits(maxMoves: number): BitGame<EightOffState> {
  const list = new MoveList(maxMoves);
  // Fixed for a deal, by column * 16 + n, its lowest n dealt cards: the top one of them; for an unsettled
  // top one, the n that is left without it; the lowest rank, where it lies, and the cards above a lower one.
  const last = new Uint8Array(COLS * 16).fill(NONE);
  const without = new Uint8Array(COLS * 16);
  const low = new Uint8Array(COLS * 16);
  const lowAt = new Uint8Array(COLS * 16);
  const buried = new Uint8Array(COLS * 16);
  const tops = new Uint8Array(COLS); // scratch

  /** Column c loses its run, or its only card above the settled ones. */
  function lift(p: Int32Array, q: number, c: number): void {
    const n = (p[q + LEFT]! >>> (4 * c)) & 15;
    const j = c * 16 + n;
    setByte(p, q + TOPS, c, n > 1 ? last[j - 1]! : NONE);
    if (n > 0) p[q + LEFT]! -= (n - without[j]!) << (4 * c);
  }

  /** The bottom card of the run on column c, whose top is `top`. */
  const headOf = (left: number, c: number, top: number): number => {
    const n = (left >>> (4 * c)) & 15;
    return n > 0 ? last[c * 16 + n]! : (top & 48) | KING;
  };

  return {
    words: WORDS,
    keyWords: 4,

    load(s, p, q) {
      p.fill(0, q, q + WORDS);
      p[q + TOPS] = p[q + TOPS + 1] = p[q + AT] = p[q + AT + 1] = 0x3f3f3f3f;
      for (let suit = 0; suit < 4; suit++) p[q + HOME]! |= s.home.count[suit]! << (4 * suit);
      for (let c = 0; c < COLS; c++) {
        const size = s.cols.len[c]!;
        let n = 0; // up to the highest unsettled card so far
        let least = 14;
        let at = 0;
        let over = 0;
        let on = NONE;
        for (let i = 0; i < size; i++) {
          const card = s.cols.at(c, i);
          const id = idOf(card);
          if (!((id & 15) === KING ? i === 0 : on === id + 1)) {
            if (i >= 15) return false;
            without[c * 16 + i + 1] = n;
            n = i + 1;
          }
          if (RANK[card]! > least) over++;
          else if (RANK[card]! < least) {
            least = RANK[card]!;
            at = i;
          }
          on = id;
          if (i >= 15) continue;
          const j = c * 16 + i + 1;
          last[j] = id;
          low[j] = least;
          lowAt[j] = at;
          buried[j] = over;
        }
        setByte(p, q + TOPS, c, on);
        p[q + LEFT]! |= n << (4 * c);
      }
      for (let i = 0; i < CELLS; i++) {
        if (s.cells[i] === NO_CARD) continue;
        const id = idOf(s.cells[i]!);
        setByte(p, q + AT, i, id);
        p[q + CELL + (id >> 5)]! |= 1 << id;
      }
      return true;
    },

    moves(p, q, out, at) {
      const left = p[q + LEFT]!;
      const free = CELLS - popcount(p[q + CELL]!) - popcount(p[q + CELL + 1]!);
      let firstEmpty = -1;
      for (let c = COLS - 1; c >= 0; c--) {
        tops[c] = getByte(p, q + TOPS, c);
        if (tops[c] === NONE) firstEmpty = c;
      }
      for (let a = 0; a < COLS; a++) {
        const top = tops[a]!;
        if (top === NONE) continue;
        const n = (left >>> (4 * a)) & 15;
        const head = headOf(left, a, top);
        const king = (head & 15) === KING;
        const run = head - top + 1;
        let to = -1;
        if (king) {
          if (n > 0) to = firstEmpty;
        } else for (let b = 0; b < COLS; b++) if (tops[b] === head + 1) to = b;
        if (to >= 0) {
          if (run <= free + 1) list.add(T2T | (a << 3) | (to << 6) | (run << 9), king ? 20 : 10);
        } else if (run <= free && !(king && firstEmpty >= 0)) {
          let takes = 0;
          for (let i = 0, k = run; k > 0; i++) {
            if (getByte(p, q + AT, i) !== NONE) continue;
            takes |= 1 << i;
            k--;
          }
          list.add(T2C | (a << 3) | (takes << 6), 30 + 4 * run + (n > 1 ? n - 2 - lowAt[a * 16 + n - 1]! : 20));
        }
      }
      if (firstEmpty >= 0) {
        for (let i = 0; i < CELLS; i++) if ((getByte(p, q + AT, i) & 15) === KING) list.add(C2T | (i << 3) | (firstEmpty << 6), 25);
      }
      return list.writeTo(out, at);
    },

    play(p, q, m) {
      const kind = m & 7;
      const from = (m >>> 3) & 7;
      const to = (m >>> 6) & 7;
      if (kind === C2F || kind === C2T) {
        const id = getByte(p, q + AT, from);
        setByte(p, q + AT, from, NONE);
        p[q + CELL + (id >> 5)]! ^= 1 << id;
        if (kind === C2F) p[q + HOME]! += 1 << ((id >> 4) * 4);
        else setByte(p, q + TOPS, to, id);
        return;
      }
      let top = getByte(p, q + TOPS, from);
      const head = headOf(p[q + LEFT]!, from, top);
      if (kind === T2F) {
        p[q + HOME]! += 1 << ((top >> 4) * 4);
        if (top === head) lift(p, q, from);
        else setByte(p, q + TOPS, from, top + 1);
        return;
      }
      lift(p, q, from);
      if (kind === T2T) {
        setByte(p, q + TOPS, to, top);
        return;
      }
      p[q + CELL + (top >> 5)]! |= ((2 << (head - top)) - 1) << top;
      for (let takes = (m >>> 6) & 255; takes; takes &= takes - 1) setByte(p, q + AT, lowBit(takes), top++);
    },

    forced(p, q) {
      const home = p[q + HOME]!;
      let open0 = 0;
      let open1 = 0;
      for (let c = 0; c < COLS; c++) {
        const t = getByte(p, q + TOPS, c);
        if (t === NONE) continue;
        if (fits(home, t)) return T2F | (c << 3);
        if (t < 32) open0 |= 1 << t;
        else open1 |= 1 << t;
      }
      const cell0 = p[q + CELL]!;
      const cell1 = p[q + CELL + 1]!;
      const next0 = (1 << (home & 15)) | (0x10000 << ((home >>> 4) & 15));
      const next1 = (1 << ((home >>> 8) & 15)) | (0x10000 << (home >>> 12));
      if (next0 & cell0 || next1 & cell1) {
        for (let i = 0; i < CELLS; i++) {
          const t = getByte(p, q + AT, i);
          if (t !== NONE && fits(home, t)) return C2F | (i << 3);
        }
      }
      // Cards whose place is open.
      const go0 = (open0 >>> 1) & cell0;
      const go1 = (open1 >>> 1) & cell1;
      if (go0 | go1) {
        for (let i = 0; i < CELLS; i++) {
          const t = getByte(p, q + AT, i);
          if (t === NONE || !((t < 32 ? go0 : go1) & (1 << t))) continue;
          for (let c = 0; c < COLS; c++) if (getByte(p, q + TOPS, c) === t + 1) return C2T | (i << 3) | (c << 6);
        }
      }
      return -1;
    },

    won: (p, q) => p[q + HOME] === ALL_HOME,

    score(p, q) {
      const left = p[q + LEFT]!;
      const home = p[q + HOME]!;
      let above = 0; // cards above a lower one of their column, less empty columns
      for (let c = 0; c < COLS; c++) {
        const top = getByte(p, q + TOPS, c);
        if (top === NONE) above--;
        const n = (left >>> (4 * c)) & 15;
        if (n === 0) continue; // built down from its King: nothing buried
        // The cards built here rank from the top's up to one under the unsettled card's; those over the lowest dealt one bury it.
        const j = c * 16 + n;
        above += buried[j]! + Math.max(0, (last[j]! & 15) - Math.max(top & 15, low[j]!));
      }
      const total = (home & 15) + ((home >>> 4) & 15) + ((home >>> 8) & 15) + (home >>> 12);
      return 52 - total + 2 * (above + popcount(p[q + CELL]!) + popcount(p[q + CELL + 1]!));
    },

    key(p, q, out, at) {
      out[at] = p[q + LEFT]!;
      out[at + 1] = p[q + CELL]!;
      out[at + 2] = p[q + CELL + 1]!;
      out[at + 3] = p[q + HOME]!;
    },
  };
}
