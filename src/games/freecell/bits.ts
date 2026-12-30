// FreeCell packed. Dealt cards leave a column only from its top, so a column
// is how many of its dealt cards are untouched, plus what was built on them.
// Every other card is home, in a cell, at the foot of an emptied column, or on
// one of its two possible parents: two bits a card. The key is five integers.
//
// Words: home counts (4 bits a suit) | untouched cards per dealt column (4
// bits) | cards in cells, black and red | cards at a column's foot | cards on
// their lower parent | on their upper parent | the top card of each column, a
// byte each | the card in each cell, a byte each | what each column stands on,
// a byte each | the tops again, as two lanes. From the tops on nothing is in
// the key: it keeps columns and cells in their places, so moves come out in
// the Game's order, and answers common questions without a walk. A card put
// back exactly where it was dealt counts as untouched again (settleIn), so one
// position has one spelling.
//
// Cards built on a column go down one rank at a time in alternating colours,
// so its top and what it stands on say how many there are and what each one's
// rank and colour is: moves() and score() are arithmetic, never a walk.

import { RANK } from '../../cards/cards.ts';
import type { FreeCellScore, FreeCellState } from './rules.ts';
import { capacity } from '../../math/build.ts';
import { MoveList } from '../../math/order.ts';
import type { BitGame } from '../../bit-game.ts';
import { ALL_HOME, SUIT_SHIFT, fitsHome, homeShift, homeTotal, nextBlack, nextRed, packHome, safeHome } from '../../bits/home.ts';
import { LANE, NONE, parentsAmong, rankOfLane, sitsOn } from '../../bits/lanes.ts';
import { link, linkOf, setTop, unlink } from '../../bits/links.ts';
import { getByte, popcount, setByte } from '../../bits/words.ts';

const HOME = 0;
const LEFT = 1;
const CELL = 2;
const FOOT = 4;
const ON = 6;
const TOPS = 10;
const CELLS_AT = 12;
/** Per column: the dealt column whose untouched cards it stands on, or MOVED | the rank of the card at its foot. */
const STANDS = 13;
const MOVED = 16;
const OPEN = 15;
const WORDS = 17;

const T2F = 0;
const C2F = 1;
const T2T = 2;
const C2T = 3;
const T2C = 4;
/** Ids of the aces by suit (S, H, D, C); a card is its ace + 2 * (rank - 1). */
const ACE = [0, 32, 33, 1];
const mv = (kind: number, from: number, to: number, count: number) => kind | (from << 4) | (to << 9) | (count << 14);

/** The twin of freecell(), for up to 4 cells and 8 columns. */
export function freecellBits(cellCount: number, cols: number, maxMoves: number, W: FreeCellScore): BitGame<FreeCellState> | undefined {
  if (cellCount > 4 || cols > 8) return undefined;
  const list = new MoveList(maxMoves);
  // Fixed for a deal. By column * 16 + cards untouched: the lowest rank among them, where it lies,
  // the cards above a lower one, the length of the alternating run on top, and the cards that go on the one below.
  const dealt = new Uint8Array(cols * 16 + 1);
  const colOf = new Uint8Array(64);
  const posOf = new Uint8Array(64);
  const low = new Uint8Array(cols * 16);
  const lowAt = new Uint8Array(cols * 16);
  const buried = new Uint8Array(cols * 16);
  const runLen = new Uint8Array(cols * 16);
  const pairs = new Uint8Array(cols * 16);
  // Scratch.
  const tops = new Uint8Array(cols);
  const built = new Uint8Array(8); // by dealt column, the cards built on what is untouched of it
  const toCell = new Int32Array(8); // priority of sending each column's top to a cell

  /** Takes the run footed by `id` off its column; returns what it sat on. Only the foot's link changes; dealt cards above it gain theirs. */
  function lift(p: Int32Array, q: number, id: number): number {
    const on = unlink(p, q + ON, id);
    if (on !== NONE) return on;
    const bit = 1 << id;
    const foot = q + FOOT + (id >> 5);
    if (p[foot]! & bit) {
      p[foot]! ^= bit;
      return NONE;
    }
    const c = colOf[id]!;
    const at = posOf[id]!;
    const n = (p[q + LEFT]! >>> (4 * c)) & 15;
    for (let i = c * 16 + at + 1; i < c * 16 + n; i++) link(p, q + ON, dealt[i]!, dealt[i - 1]!);
    p[q + LEFT]! -= (n - at) << (4 * c);
    return at > 0 ? dealt[c * 16 + at - 1]! : NONE;
  }

  /** `id` is back where it was dealt, at position `at` of column c: untouched again, and so is all that still sits on it as dealt. */
  function settleIn(p: Int32Array, q: number, c: number, at: number): void {
    for (let i = c * 16 + at; ; i++) {
      p[q + LEFT]! += 1 << (4 * c);
      const next = dealt[i + 1]!;
      if (((i + 1) & 15) === 0 || next === NONE || linkOf(p, q + ON, next) !== dealt[i]) return;
      unlink(p, q + ON, next);
    }
  }

  function put(p: Int32Array, q: number, id: number, on: number): void {
    const c = colOf[id]!;
    const at = posOf[id]!;
    if (on === NONE) {
      if (at === 0) settleIn(p, q, c, 0);
      else p[q + FOOT + (id >> 5)]! |= 1 << id;
    } else if (at < 16 && at > 0 && dealt[c * 16 + at - 1] === on && ((p[q + LEFT]! >>> (4 * c)) & 15) === at) settleIn(p, q, c, at);
    else link(p, q + ON, id, on);
  }

  /** The run footed by `foot`, `top` on top, lands on column c. */
  function land(p: Int32Array, q: number, c: number, foot: number, top: number): void {
    const on = getByte(p, q + TOPS, c);
    put(p, q, foot, on);
    if (on === NONE) setByte(p, q + STANDS, c, posOf[foot] === 0 ? colOf[foot]! : MOVED | rankOfLane(foot));
    setTop(p, q + TOPS, q + OPEN, c, top);
  }

  return {
    words: WORDS,
    keyWords: 5,

    load(s, p, q) {
      p.fill(0, q, q + WORDS);
      p[q + TOPS] = p[q + TOPS + 1] = p[q + CELLS_AT] = 0x3f3f3f3f;
      dealt.fill(NONE);
      posOf.fill(255);
      p[q + HOME] = packHome(s.home.count);
      for (let c = 0; c < cols; c++) {
        const n = s.cols.len[c]!;
        if (n > 15) return false;
        let least = 14;
        let at = 0;
        let over = 0;
        let length = 0;
        let good = 0;
        for (let i = 0; i < n; i++) {
          const card = s.cols.at(c, i);
          const id = LANE[card]!;
          dealt[c * 16 + i] = id;
          colOf[id] = c;
          posOf[id] = i;
          if (RANK[card]! > least) over++;
          else if (RANK[card]! < least) {
            least = RANK[card]!;
            at = i;
          }
          const fits = i > 0 && sitsOn(id, dealt[c * 16 + i - 1]!);
          length = fits ? length + 1 : 1;
          if (fits) good++;
          const j = c * 16 + i + 1;
          low[j] = least;
          lowAt[j] = at;
          buried[j] = over;
          runLen[j] = length;
          pairs[j] = good;
        }
        if (n > 0) setTop(p, q + TOPS, q + OPEN, c, dealt[c * 16 + n - 1]!);
        setByte(p, q + STANDS, c, c);
        p[q + LEFT]! |= n << (4 * c);
      }
      for (let i = 0; i < cellCount; i++) {
        if (s.cells[i] === 255) continue;
        const id = LANE[s.cells[i]!]!;
        setByte(p, q + CELLS_AT, i, id);
        p[q + CELL + (id >> 5)]! |= 1 << id;
      }
      return true;
    },

    moves(p, q, out, at) {
      const home = p[q + HOME]!;
      const left = p[q + LEFT]!;
      const cells = p[q + CELLS_AT]!;
      let free = 0;
      let firstFree = -1;
      for (let i = cellCount - 1; i >= 0; i--) {
        if (((cells >>> (8 * i)) & 255) !== NONE) continue;
        free++;
        firstFree = i;
      }
      let empties = 0;
      let firstEmpty = -1;
      for (let c = 0; c < cols; c++) {
        const t = getByte(p, q + TOPS, c);
        tops[c] = t;
        if (t === NONE) {
          empties++;
          if (firstEmpty < 0) firstEmpty = c;
        } else if (fitsHome(home, t)) list.add(mv(T2F, c, 0, 1), 0);
      }
      const most = capacity(free, empties);
      const mostToEmpty = empties > 0 ? capacity(free, empties - 1) : 0;

      for (let i = 0; i < cellCount; i++) {
        const id = (cells >>> (8 * i)) & 255;
        if (id !== NONE && fitsHome(home, id)) list.add(mv(C2F, i, 0, 1), 0);
      }
      for (let i = 0; i < cellCount; i++) {
        const id = (cells >>> (8 * i)) & 255;
        if (id === NONE) continue;
        if (parentsAmong(id, p[q + OPEN]!, p[q + OPEN + 1]!)) {
          for (let c = 0; c < cols; c++) if (sitsOn(id, tops[c]!)) list.add(mv(C2T, i, c, 1), 10);
        }
        if (firstEmpty >= 0) list.add(mv(C2T, i, firstEmpty, 1), 50 + rankOfLane(id));
      }
      for (let a = 0; a < cols; a++) {
        const top = tops[a]!;
        if (top === NONE) continue;
        const r0 = rankOfLane(top);
        const colour = top >> 5;
        const stands = getByte(p, q + STANDS, a);
        let j = 0; // column * 16 + untouched, for the tables; 0 has none
        let built: number; // cards built here
        let n: number; // cards in the run on top: those, and the dealt run they continue
        let least = 14; // the lowest untouched rank
        if (stands < MOVED) {
          j = stands * 16 + ((left >>> (4 * stands)) & 15);
          built = rankOfLane(dealt[j - 1]!) - r0;
          n = built + runLen[j]!;
          least = low[j]!;
        } else n = built = (stands & 15) - r0 + 1;
        const untouched = j & 15;
        const size = built + untouched;
        for (let b = 0; b < cols; b++) {
          const d = tops[b]!;
          if (d === NONE) continue;
          const k = rankOfLane(d) - r0; // cards that would go; the last of them must differ in colour from d
          if (k < 1 || k > n || k > most || (colour ^ (k - 1) ^ (d >> 5) ^ 1) & 1) continue;
          list.add(mv(T2T, a, b, k), k === size ? 15 : 20 + (k < built ? stay(untouched, least, j, built, r0, k) : untouched - (k - built) - 1 - lowAt[j - (k - built)]!));
        }
        if (firstEmpty >= 0) {
          for (let k = Math.min(n, mostToEmpty, n === size ? n - 1 : n); k >= 1; k--) {
            list.add(mv(T2T, a, firstEmpty, k), 60 + (k < built ? stay(untouched, least, j, built, r0, k) : untouched - (k - built) - 1 - lowAt[j - (k - built)]!));
          }
        }
        if (firstFree >= 0) {
          toCell[a] =
            30 + (size === 1 ? 40 : 4 * (1 < built ? stay(untouched, least, j, built, r0, 1) : untouched - (1 - built) - 1 - lowAt[j - (1 - built)]!));
        }
      }
      if (firstFree >= 0) for (let c = 0; c < cols; c++) if (tops[c] !== NONE) list.add(mv(T2C, c, firstFree, 1), toCell[c]!);
      return list.writeTo(out, at);
    },

    play(p, q, m) {
      const from = (m >>> 4) & 31;
      const to = (m >>> 9) & 31;
      const kind = m & 15;
      if (kind === C2F || kind === C2T) {
        const id = getByte(p, q + CELLS_AT, from);
        setByte(p, q + CELLS_AT, from, NONE);
        p[q + CELL + (id >> 5)]! ^= 1 << id;
        if (kind === C2F) p[q + HOME]! += 1 << homeShift(id);
        else land(p, q, to, id, id);
        return;
      }
      const top = getByte(p, q + TOPS, from);
      let foot = top;
      if (kind === T2T) for (let i = m >>> 14; i > 1; i--) foot = under(p, q, foot);
      setTop(p, q + TOPS, q + OPEN, from, lift(p, q, foot));
      if (kind === T2F) p[q + HOME]! += 1 << homeShift(top);
      else if (kind === T2C) {
        setByte(p, q + CELLS_AT, to, top);
        p[q + CELL + (top >> 5)]! |= 1 << top;
      } else land(p, q, to, foot, top);
    },

    forced(p, q) {
      const home = p[q + HOME]!;
      // Is the next card of any suit in reach at all? Mostly not.
      if (!(nextBlack(home) & (p[q + OPEN]! | p[q + CELL]!)) && !(nextRed(home) & (p[q + OPEN + 1]! | p[q + CELL + 1]!))) return -1;
      for (let c = 0; c < cols; c++) {
        const t = getByte(p, q + TOPS, c);
        if (t !== NONE && fitsHome(home, t) && safeHome(home, t)) return mv(T2F, c, 0, 1);
      }
      for (let i = 0; i < cellCount; i++) {
        const t = getByte(p, q + CELLS_AT, i);
        if (t !== NONE && fitsHome(home, t) && safeHome(home, t)) return mv(C2F, i, 0, 1);
      }
      return -1;
    },

    won: (p, q) => p[q + HOME] === ALL_HOME,

    score(p, q) {
      const home = p[q + HOME]!;
      const left = p[q + LEFT]!;
      let above = 0; // cards above a lower one of their column
      let sum = 0;
      for (let c = 0; c < cols; c++) {
        const top = getByte(p, q + TOPS, c);
        if (top === NONE) {
          sum -= W.empty;
          continue;
        }
        const stands = getByte(p, q + STANDS, c);
        if (stands >= MOVED) {
          if (stands === MOVED + 13) sum -= W.king;
          continue; // built down from its foot: nothing buried
        }
        const j = stands * 16 + ((left >>> (4 * stands)) & 15);
        // The cards built here rank from the top's up to one under the dealt card's; those over the lowest dealt one bury it.
        built[stands] = rankOfLane(dealt[j - 1]!) - rankOfLane(top);
        above += buried[j]! + Math.max(0, rankOfLane(dealt[j - 1]!) - Math.max(rankOfLane(top), low[j]! + 1));
        sum -= W.pair * pairs[j]!;
        if (rankOfLane(dealt[stands * 16]!) === 13) sum -= W.king;
      }
      let over = 0; // cards on top of the suits' next ones
      for (let suit = 0; suit < 4; suit++) {
        const count = (home >>> SUIT_SHIFT[suit]!) & 15;
        const id = ACE[suit]! + 2 * count;
        if (count === 13 || (p[q + CELL + (id >> 5)]! >>> id) & 1) continue;
        const c = colOf[id]!;
        const n = (left >>> (4 * c)) & 15;
        if (posOf[id]! < n) over += n - 1 - posOf[id]! + built[c]!;
        else {
          for (let x = id; rankOfLane(x) > 1; over++) {
            const kid = (((x >> 5) ^ 1) << 5) | (2 * (rankOfLane(x) - 2));
            if (linkOf(p, q + ON, kid) === x) x = kid;
            else if (linkOf(p, q + ON, kid | 1) === x) x = kid | 1;
            else break;
          }
        }
      }
      const links = popcount(p[q + ON]! | p[q + ON + 2]!) + popcount(p[q + ON + 1]! | p[q + ON + 3]!);
      const cells = popcount(p[q + CELL]!) + popcount(p[q + CELL + 1]!);
      return sum + W.home * (52 - homeTotal(home)) + W.above * above + W.over * over + W.cell * cells - W.pair * links;
    },

    key(p, q, out, at) {
      // Two bits a card: cell 0 0 needs no mark beyond "not home, not untouched"; foot 0 1, lower parent 1 0, upper 1 1.
      const home = p[q + HOME]!;
      out[at] = p[q + LEFT]!;
      out[at + 1] = p[q + FOOT]! | p[q + ON + 2]! | ((home & 63) << 26);
      out[at + 2] = p[q + FOOT + 1]! | p[q + ON + 3]! | (((home >>> 6) & 63) << 26);
      out[at + 3] = p[q + ON]! | p[q + ON + 2]! | ((home >>> 12) << 26);
      out[at + 4] = p[q + ON + 1]! | p[q + ON + 3]!;
    },
  };

  /** Cards above the lowest that stays when the top k of `built` cards go, some of them staying. */
  function stay(untouched: number, least: number, j: number, built: number, r0: number, k: number): number {
    return untouched === 0 || r0 + k < least ? 0 : untouched - 1 - lowAt[j]! + built - k;
  }

  /** What `id`, a card with others on it or a top, sits on. */
  function under(p: Int32Array, q: number, id: number): number {
    const on = linkOf(p, q + ON, id);
    return on !== NONE ? on : dealt[colOf[id]! * 16 + posOf[id]! - 1]!;
  }
}
