// Forty Thieves: two decks, ten columns of four cards dealt face up, the other
// 64 cards a stock that turns one card at a time onto the waste (no redeal).
// Columns build down in suit (any card may start an empty column); only the
// top of a column or the waste is playable. Eight foundations build up in
// suit from the Ace to the King; any Ace may start any empty one. Cards never
// come back from a foundation.
//
// A column is a chain: after the deal, cards only land on a same-suit card one
// rank higher, so everything above the first few dealt cards descends in one
// suit. Same-suit runs move together when there are empty columns to shuttle
// through: up to 2^(empty columns, not counting the destination) cards, as
// the app allows. Each such move is a series of single-card moves in the app.
//
// Layout: tableau (10), stock (1, top card last), waste (1), foundation (8).
// Left out: cards back from the foundations. Run moves are the app's own
// limit, no more. Foundation piles are named as the app names them: an Ace
// takes the lowest-numbered empty one, others the lowest one that fits.
//
// Search: by a score, in a beam. Three tries in four are `brief`. They skip
// moves that hardly ever help:
// - Splitting a run, unless the card that uncovers can go somewhere at once.
// - The same for a whole run to an empty column. There it's also fine when the
//   top of the waste would go on what is uncovered.
// - Drawing a card for an empty column, unless it's the stock's next one, a King,
//   or one that the top of a column would go onto.
//
// The fourth has them all, so an exhausted search is a proof. What is always
// skipped, and why nothing is lost by it:
// - A safe card (both copies of every lower card of its suit are home) goes
//   home at once: nothing could ever want to sit on it. So no draw goes past one.
// - Every draw is part of the play it leads to. Column moves neither help nor
//   hinder a draw, so drawing can wait until the card is wanted.
// - Columns are alike, so the first empty one stands for all, and a whole
//   column never moves to an empty one. Foundations of a suit are alike too.
// - dead() drops a position when no column can ever be emptied, even if a card
//   that moves were still in its old place as well. A won game has ten empty.
//
// The stock is never reordered and never refilled, so it is always a prefix of
// the dealt stock: its key is its length. Foundations follow from the rest.

import { fortyThievesBits, type FortyThievesTuning } from './bits.ts';
import { BitSearch } from '../../search/bit-search.ts';
import { inWasm } from '../../search/wasm.ts';
import { fortyThievesWasm } from './wasm.ts';
import { NO_CARD, RANK, SUIT, formatCard, type Card } from '../../cards/cards.ts';
import { dealing, empty, pack } from '../../cards/deck.ts';
import { checkGroups, checkPack, readGroup, type Layout } from '../../cards/layout.ts';
import { moveStep, pile, type Step } from '../../cards/step.ts';
import type { Game, Weights } from '../../game.ts';
import { capacity } from '../../math/build.ts';
import { Columns } from '../../math/columns.ts';
import { Hasher, addInto, finish, type Hash64 } from '../../math/hash.ts';
import { bareInSuit } from '../../math/home.ts';
import { MoveList } from '../../math/order.ts';

const COLS = 10;
const FOUNDATIONS = 8;
const DECK = 104;
const LONGEST = 27; // longest dealt column: a K..A run on top must still fit in 40

export type FortyThievesGroup = 'tableau' | 'stock' | 'waste' | 'foundation';
export type FortyThievesLayout = Layout<FortyThievesGroup>;

export interface FortyThievesState {
  cols: Columns; // all face up
  stock: Uint8Array; // the dealt stock, bottom first; only [0, stockLen) is still there
  stockLen: number;
  waste: Uint8Array; // bottom first
  wasteLen: number;
  height: Uint8Array; // per foundation, its cards; 0 is empty
  suit: Uint8Array; // per foundation, its suit, meaningful while height > 0
  copies: Uint8Array; // copies of each card on the foundations, 0..2
  homeTotal: number;
}

// Move: kind | from << 3 | to << 7 | count << 11. Undo tokens are the move:
// everything undo needs (the card that went home) is read back from the
// foundation, which play() leaves holding it.
const T2F = 0; // column top to foundation `to`
const W2F = 1; // waste top to foundation `to`
const T2T = 2; // `count` cards column to column
const W2T = 3; // waste top to column
const S2F = 4; // draw `count` cards, the last straight to foundation `to`
const S2T = 5; // draw `count` cards, the last straight to column `to`
const mv = (kind: number, from: number, to: number, count: number) => kind | (from << 3) | (to << 7) | (count << 11);
const KIND = (m: number) => m & 7;
const FROM = (m: number) => (m >>> 3) & 15;
const TO = (m: number) => (m >>> 7) & 15;
const COUNT = (m: number) => (m >>> 11) & 127;

// Score weights, found by a machine: it changed a few at a time, played 3,000
// deals with them, and kept what took the least searching per win.
const HOME = 8; // per card not yet home
const BLOCKED = 11; // per card sitting above a lower one
const BURIED = 51; // per waste card under the top one
const SEAM = 14; // per card lying on one it doesn't go on
const EMPTY = 56; // per empty column: off
// Starts one wide: the best looking move, and only when that fails, more.
const WEIGHTS: Weights = { score: 1, depth: 0, beam: 1, tries: 2, shake: 21, worn: 72, brief: 4 };
// Move priorities (lower first); they break the score's ties.
const P_HOME = 0;
const P_WASTE = 10;
const P_STOCK_HOME = 8;
const P_STOCK_COL = 12;
const P_WHOLE = 5;
const P_RUN = 20;
const P_EMPTY_WASTE = 50;
const P_EMPTY = 60;

const TUNING: FortyThievesTuning = {
  score: { home: HOME, blocked: BLOCKED, buried: BURIED, seam: SEAM, empty: EMPTY },
  order: {
    home: P_HOME, waste: P_WASTE, stockHome: P_STOCK_HOME, stockCol: P_STOCK_COL, whole: P_WHOLE,
    run: P_RUN, emptyWaste: P_EMPTY_WASTE, empty: P_EMPTY,
  },
};

export function fortyThieves(): Game<FortyThievesState, FortyThievesGroup> {
  const hasher = new Hasher();
  const part: Hash64 = { lo: 0, hi: 1 };
  const acc: Hash64 = { lo: 0, hi: 1 };
  const maxMoves = 600;
  const list = new MoveList(maxMoves);
  const homeFor = new Int8Array(52); // moves(): per card, the foundation it would go to next
  const colA = new Int8Array(52); // moves(): per card, the first column whose top it builds on
  const colB = new Int8Array(52); // moves(): ...and the second
  const freed = new Uint8Array(52); // dead(): per card, the copies that are home or may get free
  const open = new Uint8Array(53); // dead(): cards that may lie on top of a column
  const left = new Uint8Array(COLS + 1); // dead(): cards not yet freed in each column, then the waste

  const wasteTop = (s: FortyThievesState) => (s.wasteLen ? s.waste[s.wasteLen - 1]! : NO_CARD);

  /** The foundation `card` would go to, or -1: an Ace the first empty one, else the first one at rank - 1 in its suit. */
  function foundationFor(s: FortyThievesState, card: Card): number {
    const r = RANK[card]!;
    if (r === 1) {
      for (let i = 0; i < FOUNDATIONS; i++) if (s.height[i] === 0) return i;
      return -1;
    }
    const suit = SUIT[card]!;
    for (let i = 0; i < FOUNDATIONS; i++) if (s.height[i] === r - 1 && s.suit[i] === suit) return i;
    return -1;
  }

  /** Is there a column whose top card is `card`? */
  function shows(s: FortyThievesState, card: Card): boolean {
    for (let c = 0; c < COLS; c++) if (s.cols.top(c) === card) return true;
    return false;
  }

  /** Could `card` go to a foundation or onto a column, if it were free? */
  const goes = (s: FortyThievesState, card: Card) => foundationFor(s, card) >= 0 || (RANK[card] !== 13 && shows(s, card + 1));

  /** Puts `card` on foundation f. */
  function sendHome(s: FortyThievesState, f: number, card: Card): void {
    if (s.height[f] === 0) s.suit[f] = SUIT[card]!;
    s.height[f]!++;
    s.copies[card]!++;
    s.homeTotal++;
  }

  /** Takes foundation f's top card back off, and returns it. */
  function takeHome(s: FortyThievesState, f: number): Card {
    const card = s.suit[f]! * 13 + s.height[f]! - 1;
    s.height[f]!--;
    s.copies[card]!--;
    s.homeTotal--;
    return card;
  }

  /** dead(): could the cards below `card` in its suit go home, so that it can? */
  function mayGoHome(s: FortyThievesState, card: Card): boolean {
    const need = s.copies[card]! + 1; // the second copy needs both of each
    for (let c = card - RANK[card]! + 1; c < card; c++) if (freed[c]! < need) return false;
    return true;
  }

  /** No column can ever be emptied, even if a card could go to a new place and still be in its old one. */
  function stuck(s: FortyThievesState): boolean {
    const { cols } = s;
    if (cols.empties() > 0) return false;
    freed.set(s.copies);
    open.fill(0);
    for (let i = 0; i < s.stockLen; i++) freed[s.stock[i]!]!++;
    for (let c = 0; c < COLS; c++) {
      left[c] = cols.len[c]!;
      freed[cols.top(c)]!++;
      open[cols.top(c)] = 1;
    }
    left[COLS] = s.wasteLen;
    if (s.wasteLen > 0) freed[wasteTop(s)]!++;
    for (let more = true; more; ) {
      more = false;
      for (let card = 50; card >= 0; card--) {
        if (RANK[card] !== 13 && open[card + 1] && freed[card]! > s.copies[card]!) open[card] = 1;
      }
      for (let c = 0; c <= COLS; c++) {
        const at = (i: number) => (c < COLS ? cols.at(c, i) : s.waste[i]!);
        while (left[c]! > 0) {
          const card = at(left[c]! - 1);
          if (!(RANK[card] !== 13 && open[card + 1]) && !mayGoHome(s, card)) break;
          more = true;
          if (--left[c]! === 0) {
            if (c < COLS) return false;
            break;
          }
          const next = at(left[c]! - 1);
          freed[next]!++;
          if (c < COLS) open[next] = 1;
        }
      }
    }
    return true;
  }

  const game: Game<FortyThievesState, FortyThievesGroup> = {
    id: 'forty-thieves',
    complete: true,
    groups: ['tableau', 'stock', 'waste', 'foundation'],
    stock: { to: 'waste', count: 1 },
    maxMoves,
    maxStates: 30_000,
    grading: { by: 'search', cuts: [4_100, 9_550] },
    search: inWasm(fortyThievesWasm(TUNING, WEIGHTS), BitSearch),
    bits: fortyThievesBits(maxMoves, TUNING),

    /** Two packs, each spades, hearts, clubs, diamonds (card.toys' order); ten columns of four face up; 64 to the stock. */
    ...dealing(pack(2, [0, 1, 3, 2]), (d) => {
      const tableau = Array.from({ length: COLS }, () => d.take(4, true));
      return { tableau, stock: [d.rest(false)], waste: empty(1), foundation: empty(FOUNDATIONS) };
    }),

    load(layout: FortyThievesLayout): FortyThievesState {
      checkGroups(layout, game.groups);
      const tableau = readGroup(layout, 'tableau', COLS);
      const stock = readGroup(layout, 'stock', 1)[0]!;
      const waste = readGroup(layout, 'waste', 1)[0]!;
      const foundation = readGroup(layout, 'foundation', FOUNDATIONS);
      checkPack([...tableau, stock, waste, ...foundation], 2);
      const s: FortyThievesState = {
        cols: new Columns(COLS),
        stock: new Uint8Array(DECK),
        stockLen: stock.cards.length,
        waste: new Uint8Array(DECK),
        wasteLen: waste.cards.length,
        height: new Uint8Array(FOUNDATIONS),
        suit: new Uint8Array(FOUNDATIONS),
        copies: new Uint8Array(52),
        homeTotal: 0,
      };
      s.cols.load(tableau, false, LONGEST);
      s.stock.set(stock.cards);
      s.waste.set(waste.cards);
      foundation.forEach((p, i) => {
        p.cards.forEach((c, k) => {
          if (SUIT[c] !== SUIT[p.cards[0]!] || RANK[c] !== k + 1) throw new Error(`boring-dealer: foundation ${i} out of order`);
          s.copies[c]!++;
        });
        s.height[i] = p.cards.length;
        s.suit[i] = p.cards.length ? SUIT[p.cards[0]!]! : 0;
        s.homeTotal += p.cards.length;
      });
      return s;
    },

    moves(s, out, at, brief) {
      const { cols } = s;
      const emptyCols = cols.empties();
      const firstEmpty = cols.firstEmpty();
      const toLive = capacity(0, emptyCols); // longest run onto a non-empty column
      const toEmpty = emptyCols > 0 ? capacity(0, emptyCols - 1) : 0;

      // To the foundations (the safe ones are forced() and never get here).
      for (let c = 0; c < COLS; c++) {
        const t = cols.top(c);
        if (t === NO_CARD) continue;
        const f = foundationFor(s, t);
        if (f >= 0) list.add(mv(T2F, c, f, 1), P_HOME);
      }
      const w = wasteTop(s);
      if (w !== NO_CARD) {
        const f = foundationFor(s, w);
        if (f >= 0) list.add(mv(W2F, 0, f, 1), P_HOME);
        for (let c = 0; c < COLS; c++) {
          const d = cols.top(c);
          if (d !== NO_CARD && d === w + 1 && RANK[w]! < 13) list.add(mv(W2T, 0, c, 1), P_WASTE);
        }
        if (firstEmpty >= 0) list.add(mv(W2T, 0, firstEmpty, 1), P_EMPTY_WASTE);
      }
      // Column to column.
      for (let a = 0; a < COLS; a++) {
        const run = cols.suitRun(a);
        if (run === 0) continue;
        const n0 = cols.len[a]!;
        const head0 = cols.top(a);
        for (let b = 0; b < COLS; b++) {
          if (b === a) continue;
          const d = cols.top(b);
          if (d === NO_CARD || SUIT[d] !== SUIT[head0]) continue;
          // The run is head0, head0 + 1, ...: it takes d - head0 cards to reach the one that fits on d.
          const k = d - head0;
          if (k < 1 || k > run || k > toLive) continue;
          if (k < run && brief && !goes(s, head0 + k)) continue;
          list.add(mv(T2T, a, b, k), k === n0 ? P_WHOLE : P_RUN);
        }
        if (firstEmpty >= 0) {
          const most = Math.min(run, toEmpty, run === n0 ? run - 1 : run);
          for (let k = most; k >= 1; k--) {
            const y = cols.at(a, n0 - k - 1); // the card under them
            if (brief && !goes(s, y) && !(k === run && RANK[y] !== 1 && y - 1 === w)) continue;
            list.add(mv(T2T, a, firstEmpty, k), P_EMPTY + (k === n0 ? 0 : 1));
          }
        }
      }
      // Stock: draw to a card that has somewhere to go, and play it.
      if (s.stockLen > 0) {
        homeFor.fill(-1);
        colA.fill(-1);
        colB.fill(-1);
        for (let i = 0; i < FOUNDATIONS; i++) {
          if (s.height[i]! > 0 && s.height[i]! < 13) {
            const need = s.suit[i]! * 13 + s.height[i]!;
            if (homeFor[need]! < 0) homeFor[need] = i;
          }
        }
        let firstEmptyFoundation = -1;
        for (let i = 0; i < FOUNDATIONS; i++) if (s.height[i] === 0) { firstEmptyFoundation = i; break; }
        for (let c = 0; c < COLS; c++) {
          const d = cols.top(c);
          if (d !== NO_CARD && RANK[d]! > 1) {
            if (colA[d - 1]! < 0) colA[d - 1] = c;
            else colB[d - 1] = c;
          }
        }
        for (let k = 1; k <= s.stockLen; k++) {
          const card = s.stock[s.stockLen - k]!;
          const f = RANK[card] === 1 ? firstEmptyFoundation : homeFor[card]!;
          if (f >= 0) {
            list.add(mv(S2F, 0, f, k), P_STOCK_HOME + k);
            if (bareInSuit(s.copies, card)) break;
          }
          if (colA[card]! >= 0) list.add(mv(S2T, 0, colA[card]!, k), P_STOCK_COL + k);
          if (colB[card]! >= 0) list.add(mv(S2T, 0, colB[card]!, k), P_STOCK_COL + k);
          const useful = k === 1 || RANK[card] === 13 || (RANK[card] !== 1 && shows(s, card - 1));
          if (firstEmpty >= 0 && (!brief || useful)) list.add(mv(S2T, 0, firstEmpty, k), P_EMPTY_WASTE + k);
        }
      }
      return list.writeTo(out, at);
    },

    play(s, m) {
      const { cols } = s;
      const from = FROM(m);
      const to = TO(m);
      switch (KIND(m)) {
        case T2F:
          sendHome(s, to, cols.pop(from));
          break;
        case W2F:
          sendHome(s, to, s.waste[--s.wasteLen]!);
          break;
        case T2T:
          cols.move(from, to, COUNT(m));
          break;
        case W2T:
          cols.push(to, s.waste[--s.wasteLen]!);
          break;
        case S2F:
        case S2T: {
          const k = COUNT(m);
          for (let i = 1; i < k; i++) s.waste[s.wasteLen++] = s.stock[s.stockLen - i]!;
          s.stockLen -= k;
          const card = s.stock[s.stockLen]!;
          if (KIND(m) === S2F) sendHome(s, to, card);
          else cols.push(to, card);
          break;
        }
      }
      return m;
    },

    undo(s, m) {
      const { cols } = s;
      const from = FROM(m);
      const to = TO(m);
      switch (KIND(m)) {
        case T2F:
          cols.push(from, takeHome(s, to));
          break;
        case W2F:
          s.waste[s.wasteLen++] = takeHome(s, to);
          break;
        case T2T:
          cols.move(to, from, COUNT(m));
          break;
        case W2T:
          s.waste[s.wasteLen++] = cols.pop(to);
          break;
        case S2F:
          takeHome(s, to);
          s.stockLen += COUNT(m);
          s.wasteLen -= COUNT(m) - 1;
          break;
        case S2T:
          cols.pop(to);
          s.stockLen += COUNT(m);
          s.wasteLen -= COUNT(m) - 1;
          break;
      }
    },

    forced(s) {
      const { cols } = s;
      // Safe plays home first: a column top, the waste, the stock's top card.
      for (let c = 0; c < COLS; c++) {
        const t = cols.top(c);
        if (t === NO_CARD || !bareInSuit(s.copies, t)) continue;
        const f = foundationFor(s, t);
        if (f >= 0) return mv(T2F, c, f, 1);
      }
      const w = wasteTop(s);
      if (w !== NO_CARD && bareInSuit(s.copies, w)) {
        const f = foundationFor(s, w);
        if (f >= 0) return mv(W2F, 0, f, 1);
      }
      const x = s.stockLen > 0 ? s.stock[s.stockLen - 1]! : NO_CARD;
      if (x !== NO_CARD && bareInSuit(s.copies, x)) {
        const f = foundationFor(s, x);
        if (f >= 0) return mv(S2F, 0, f, 1);
      }
      return -1;
    },

    won: (s) => s.homeTotal === DECK,
    dead: stuck,

    score(s) {
      // Cards not home, cards sitting above a lower one (each must move before
      // that one can go home), cards buried in the waste, seams, and empty columns.
      const { cols } = s;
      let seams = 0;
      for (let c = 0; c < COLS; c++) {
        for (let i = 1; i < cols.len[c]!; i++) if (RANK[cols.at(c, i - 1)] === 1 || cols.at(c, i) !== cols.at(c, i - 1) - 1) seams++;
      }
      return HOME * (DECK - s.homeTotal) + BLOCKED * cols.blocked() + BURIED * Math.max(0, s.wasteLen - 1) + SEAM * seams - EMPTY * cols.empties();
    },
    weights: WEIGHTS,

    hash({ cols, waste, wasteLen, stockLen }, out) {
      // Columns are interchangeable. The stock is a prefix of the dealt one, so
      // its length says it all; the waste's order matters; foundations follow.
      acc.lo = 0;
      acc.hi = 0;
      cols.addKeys(acc);
      hasher.begin(2 + stockLen).addRange(waste, 0, wasteLen).end(part);
      addInto(acc, part);
      finish(acc, out);
    },

    steps(_, m, out: Step[]) {
      const from = FROM(m);
      const to = TO(m);
      switch (KIND(m)) {
        case T2F:
          out.push(moveStep(pile('tableau', from), pile('foundation', to)));
          break;
        case W2F:
          out.push(moveStep(pile('waste'), pile('foundation', to)));
          break;
        case T2T:
          out.push(moveStep(pile('tableau', from), pile('tableau', to), COUNT(m)));
          break;
        case W2T:
          out.push(moveStep(pile('waste'), pile('tableau', to)));
          break;
        case S2F:
        case S2T: {
          for (let i = 0; i < COUNT(m); i++) out.push({ type: 'deal' });
          out.push(moveStep(pile('waste'), KIND(m) === S2F ? pile('foundation', to) : pile('tableau', to)));
          break;
        }
      }
    },

    dump({ cols, stock, stockLen, waste, wasteLen, height, suit }) {
      const list = (a: Uint8Array, n: number) => Array.from(a.subarray(0, n), (x) => formatCard(x)).join(' ');
      const found = Array.from(height, (h, i) => (h ? formatCard(suit[i]! * 13 + h - 1) : '--')).join(' ');
      return `${cols.dump()}\nstock: ${list(stock, stockLen)}\nwaste: ${list(waste, wasteLen)}\nfound: ${found}`;
    },
  };
  return game;
}
