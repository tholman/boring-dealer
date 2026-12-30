// Scorpion: seven columns, some cards face down at the bottom. Build down in
// suit (a card goes only onto the card of its own suit one rank higher), so
// every card has exactly one possible parent. Any face-up card moves together
// with every card above it, in sequence or not; only kings fill empty
// columns. A face-down card turns over when it is exposed. A stock deal puts
// the top card of the stock on column 1, the next on column 2, the next on
// column 3 (as many as are left, up to three), face up. A complete K..A run of
// one suit at the top of a column graduates to a foundation on its own, after
// every move and deal, and the exposed card turns over. Won when all four
// suits have graduated.
//
// Layout: tableau (7 piles, face-down cards first, marked with `~` or
// faceUp: false), stock (1 pile, bottom first; the top is dealt first),
// foundation (4 piles, each empty or a whole K..A run). Nothing is left out:
// no card can ever leave a graduated run.
//
// Every card has exactly one parent, so a move is one-way: a card cannot go
// back onto what it sat on (that is its parent, and it is not a column top).
// Positions are reached by many orders of the same moves; hash() merges them,
// and locked() sees nearly every position that can no longer be won, so most
// lost deals are proven on the spot. No move is forced: every
// attempt to autoplay "a card onto its parent" found a position it lost.

import { scorpionBits } from './bits.ts';
import { BitSearch } from '../../search/bit-search.ts';
import { inWasm } from '../../search/wasm.ts';
import { scorpionWasm } from './wasm.ts';
import { RANK, formatCard } from '../../cards/cards.ts';
import { dealing, empty, pack } from '../../cards/deck.ts';
import { checkGroups, checkPack, readGroup, type Layout } from '../../cards/layout.ts';
import { moveStep, pile } from '../../cards/step.ts';
import type { Game } from '../../game.ts';
import { Columns } from '../../math/columns.ts';
import { Hasher, addInto, finish, type Hash64 } from '../../math/hash.ts';
import { MoveList } from '../../math/order.ts';

const COLS = 7;
const STOCK_MAX = 52;

export type ScorpionGroup = 'tableau' | 'stock' | 'foundation';
export type ScorpionLayout = Layout<ScorpionGroup>;

export interface ScorpionState {
  cols: Columns;
  stock: Uint8Array; // bottom first; the top (stock[stockLen - 1]) is dealt first
  stockLen: number;
  graduated: number; // runs graduated
  history: Uint8Array; // per graduation, in order: column | suit << 3 | turned << 5
  historyLen: number;
  vacant: number[]; // the foundation pile each graduation takes, by how many have gone before
}

// Move: kind | from << 2 | to << 5 | count << 8. A deal is just DEAL.
// Undo token, a move: the move, bit 14 when the source's new top turned over,
// the number of runs it graduated (<< 15). A deal: DEAL, the number of cards
// dealt (<< 2), the number of runs graduated (<< 4). What a graduation needs
// back (column, suit, whether the card under it turned over) is on the
// state's `history` stack, one byte each.
const T2T = 0; // `count` cards column to column
const DEAL = 1;
const mv = (kind: number, from: number, to: number, count: number) => kind | (from << 2) | (to << 5) | (count << 8);
const KIND = (m: number) => m & 3;
const FROM = (m: number) => (m >>> 2) & 7;
const TO = (m: number) => (m >>> 5) & 7;
const COUNT = (m: number) => (m >>> 8) & 63;
const FLIPPED = (t: number) => (t >>> 14) & 1;
const GRADUATED = (t: number) => (t >>> 15) & 7;
const DEALT = (t: number) => (t >>> 2) & 3;
const DEAL_GRADUATED = (t: number) => (t >>> 4) & 7;

export function scorpion(): Game<ScorpionState, ScorpionGroup> {
  const hasher = new Hasher();
  const part: Hash64 = { lo: 0, hi: 1 };
  const acc: Hash64 = { lo: 0, hi: 1 };
  const maxMoves = 52 + 2;
  const list = new MoveList(maxMoves);
  const topOf = new Uint8Array(53); // column + 1 when the card is a column top
  // locked(): each card's column and place in it (-1: in the stock, or home), and whether it can leave its place.
  const colOf = new Int8Array(53);
  const placeOf = new Int8Array(53);
  const leaves = new Uint8Array(52);

  /** Graduates the complete K..A runs at the top of column c, as many as there are. Returns how many. */
  function graduate(s: ScorpionState, c: number): number {
    const { cols } = s;
    let done = 0;
    for (;;) {
      const suit = cols.fullRun(c);
      if (suit < 0) return done;
      cols.liftRun(c);
      s.graduated++;
      s.history[s.historyLen++] = c | (suit << 3) | (cols.reveal(c) << 5);
      done++;
    }
  }

  /** Puts back the last graduation. */
  function ungraduate(s: ScorpionState): void {
    const rec = s.history[--s.historyLen]!;
    const c = rec & 7;
    if (rec & 32) s.cols.hide(c);
    s.cols.dropRun(c, (rec >>> 3) & 3);
    s.graduated--;
  }

  /**
   * Is it over? Every card but a king must end up on its parent P, and it gets one move for that, so it
   * must be able to leave where it lies:
   * - face down, once the card on it has left;
   * - once whatever lies on P has left;
   * - if P lies over it in the same column, once P is carried off, by itself or by a card between.
   * A king can leave when a column can be emptied (its bottom card leaves), or when its whole suit can
   * get to it and go home. Say a card that can leave has left, and look again, until nothing changes: more
   * than real play could ever manage. A card that must leave and still can't, never will.
   */
  function locked(s: ScorpionState): boolean {
    const { cols } = s;
    colOf.fill(-1);
    leaves.fill(0);
    let empty = false; // a column can be empty
    for (let c = 0; c < COLS; c++) {
      if (cols.len[c] === 0) empty = true;
      for (let i = 0; i < cols.len[c]!; i++) {
        colOf[cols.at(c, i)] = c;
        placeOf[cols.at(c, i)] = i;
      }
    }
    const seated = (card: number) => RANK[card] !== 13 && colOf[card] === colOf[card + 1] && placeOf[card] === placeOf[card + 1]! + 1;
    const clear = (c: number, i: number) => i + 1 === cols.len[c] || leaves[cols.at(c, i + 1)] === 1; // nothing on it any more
    const canLeave = (card: number): boolean => {
      const c = colOf[card]!;
      const i = placeOf[card]!;
      if (i < cols.down[c]! && !clear(c, i)) return false;
      if (RANK[card] === 13) {
        if (empty) return true;
        for (let x = card - 12; x < card; x++) if (colOf[x]! >= 0 && !leaves[x] && !seated(x)) return false;
        return true;
      }
      const pc = colOf[card + 1]!;
      const pi = placeOf[card + 1]!;
      if (pc < 0) return true; // in the stock: who knows where it lands
      if (!clear(pc, pi)) return false;
      if (pc !== c || pi < i) return true;
      for (let k = i + 1; k <= pi; k++) if (leaves[cols.at(c, k)]) return true;
      return false;
    };
    for (let more = true; more; ) {
      more = false;
      for (let card = 0; card < 52; card++) {
        if (colOf[card]! < 0 || leaves[card] || seated(card) || !canLeave(card)) continue;
        leaves[card] = 1;
        if (placeOf[card] === 0) empty = true;
        more = true;
      }
    }
    for (let card = 0; card < 52; card++) {
      const c = colOf[card]!;
      if (c < 0) continue;
      if (RANK[card] !== 13 && !leaves[card] && !seated(card)) return true;
      if (placeOf[card]! < cols.down[c]! && !clear(c, placeOf[card]!)) return true;
    }
    return false;
  }

  const game: Game<ScorpionState, ScorpionGroup> = {
    id: 'scorpion',
    groups: ['tableau', 'stock', 'foundation'],
    stock: { to: 'tableau', count: 3, spread: true },
    maxMoves,
    maxStates: 10_000,
    grading: { by: 'player', cuts: [0.675, 0.975] },

    /** Seven columns of seven, three face down in the first four; 3 to the stock. */
    ...dealing(pack(), (d) => {
      const tableau = Array.from({ length: COLS }, (_, i) => [...d.take(i < 4 ? 3 : 0, false), ...d.take(i < 4 ? 4 : 7, true)]);
      return { tableau, stock: [d.rest(false)], foundation: empty(4) };
    }),

    load(layout: ScorpionLayout): ScorpionState {
      checkGroups(layout, game.groups);
      const tableau = readGroup(layout, 'tableau', COLS);
      const stock = readGroup(layout, 'stock', 1)[0]!;
      const foundation = readGroup(layout, 'foundation', 4);
      checkPack([...tableau, stock, ...foundation], 1);
      const s: ScorpionState = {
        cols: new Columns(COLS),
        stock: new Uint8Array(STOCK_MAX),
        stockLen: stock.cards.length,
        graduated: 0,
        history: new Uint8Array(8),
        historyLen: 0,
        vacant: [],
      };
      s.cols.load(tableau, true);
      for (let c = 0; c < COLS; c++) {
        if (s.cols.len[c]! > 0 && s.cols.down[c] === s.cols.len[c]) throw new Error('boring-dealer: a column with no face-up card');
      }
      s.stock.set(stock.cards);
      foundation.forEach((p, i) => {
        if (p.cards.length === 0) return;
        const king = p.cards[0]!;
        if (p.cards.length !== 13 || RANK[king] !== 13 || p.cards.some((c, j) => c !== king - j)) {
          throw new Error(`boring-dealer: foundation ${i} is not a whole K..A run`);
        }
        s.graduated++;
        s.vacant.push(i);
      });
      for (let i = 0; i < 4; i++) if (!s.vacant.includes(i)) s.vacant.push(i);
      // A run already complete goes home before anything else can happen.
      for (let c = 0; c < COLS; c++) graduate(s, c);
      return s;
    },

    moves(s, out, at) {
      const { cols } = s;
      const firstEmpty = cols.firstEmpty();
      for (let c = 0; c < COLS; c++) if (cols.len[c]) topOf[cols.top(c)] = c + 1;
      for (let a = 0; a < COLS; a++) {
        const len = cols.len[a]!;
        if (len === 0) continue;
        const down = cols.down[a]!;
        for (let i = down; i < len; i++) {
          const card = cols.at(a, i);
          const reveals = i === down && down > 0;
          if (RANK[card] === 13) {
            if (firstEmpty >= 0 && i > 0) list.add(mv(T2T, a, firstEmpty, len - i), reveals ? 12 : 40);
            continue;
          }
          const b = topOf[card + 1]! - 1;
          if (b < 0 || b === a) continue;
          list.add(mv(T2T, a, b, len - i), reveals ? 10 - down : i === 0 ? 15 : 30);
        }
      }
      for (let c = 0; c < COLS; c++) if (cols.len[c]) topOf[cols.top(c)] = 0;
      if (s.stockLen > 0) list.add(DEAL, 100);
      return list.writeTo(out, at);
    },

    play(s, m) {
      const { cols } = s;
      if (KIND(m) === DEAL) {
        const dealt = s.stockLen < 3 ? s.stockLen : 3;
        for (let k = 0; k < dealt; k++) cols.push(k, s.stock[--s.stockLen]!);
        let graduated = 0;
        for (let k = 0; k < dealt; k++) graduated += graduate(s, k);
        return DEAL | (dealt << 2) | (graduated << 4);
      }
      const from = FROM(m);
      const to = TO(m);
      cols.move(from, to, COUNT(m));
      const token = m | (cols.reveal(from) << 14);
      return token | ((graduate(s, from) + graduate(s, to)) << 15);
    },

    undo(s, t) {
      const { cols } = s;
      if (KIND(t) === DEAL) {
        for (let g = DEAL_GRADUATED(t); g > 0; g--) ungraduate(s);
        for (let k = DEALT(t) - 1; k >= 0; k--) s.stock[s.stockLen++] = cols.pop(k);
        return;
      }
      const from = FROM(t);
      for (let g = GRADUATED(t); g > 0; g--) ungraduate(s);
      if (FLIPPED(t)) cols.hide(from);
      cols.move(TO(t), from, COUNT(t));
    },

    won: (s) => s.graduated === 4,

    dead: locked,

    hash(s, out) {
      // Columns 1-3 take the stock cards by position; every other column, and
      // all of them once the stock is gone, are interchangeable. Graduated
      // runs follow from the cards that are left.
      const { cols } = s;
      acc.lo = 0;
      acc.hi = 0;
      const fixed = s.stockLen > 0 ? 3 : 0;
      cols.addKeys(acc, fixed);
      hasher.begin(100 + s.stockLen);
      for (let c = 0; c < fixed; c++) {
        cols.addCards(hasher.add(0xff00 + cols.down[c]!), c);
      }
      hasher.end(part);
      addInto(acc, part);
      finish(acc, out);
    },

    steps(s, m, out) {
      // Plays the move and takes it back, to learn which runs it graduates.
      const graduated = s.graduated;
      const historyLen = s.historyLen;
      if (KIND(m) === DEAL) out.push({ type: 'deal' });
      else out.push(moveStep(pile('tableau', FROM(m)), pile('tableau', TO(m)), COUNT(m)));
      const token = game.play(s, m);
      for (let i = historyLen; i < s.historyLen; i++) {
        out.push(moveStep(pile('tableau', s.history[i]! & 7), pile('foundation', s.vacant[graduated + i - historyLen]!), 13));
      }
      game.undo(s, token);
    },

    search: inWasm(scorpionWasm, BitSearch),
    bits: scorpionBits(),

    dump(s) {
      const stock = Array.from(s.stock.subarray(0, s.stockLen), (c) => formatCard(c, false)).join(' ');
      return `${s.cols.dump()}\nstock: ${stock}\ngraduated: ${s.graduated}`;
    },
  };
  return game;
}
