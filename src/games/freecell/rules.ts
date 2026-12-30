// FreeCell: all cards face up in columns, free cells that hold one card each,
// build down in alternating colours, foundations by suit from the Ace.
// Moves of several cards are supermoves, limited to what single-card moves
// through the free space could do (math/build capacity).
//
// Layout: tableau (`columns` piles), cell (`cells`), foundation (4, SUITS
// order, each A.. of its suit).
//
// Cards never come back from the foundations, as in Microsoft's FreeCell: under
// those rules an exhausted search is a proof. Where the host lets them come
// back, set `returns`: every solution is still legal, but a rare deal might
// need one, so an exhausted search says 'gave-up'.
//
// Search: best-first on score(), which SCORE below spells out. Safe cards go
// home at once (forced).

import { freecellBits } from './bits.ts';
import { BitSearch } from '../../search/bit-search.ts';
import { inWasm } from '../../search/wasm.ts';
import { freecellWasm } from './wasm.ts';
import { NO_CARD, RANK, RED, SUIT, formatCard } from '../../cards/cards.ts';
import { dealing, empty, pack } from '../../cards/deck.ts';
import { checkGroups, checkPack, readGroup, type Layout } from '../../cards/layout.ts';
import { moveStep, pile } from '../../cards/step.ts';
import type { Game, Weights } from '../../game.ts';
import { capacity, fitsAlternate } from '../../math/build.ts';
import { Columns } from '../../math/columns.ts';
import { addCard, finish, type Hash64 } from '../../math/hash.ts';
import { SuitFoundations } from '../../math/home.ts';
import { MoveList } from '../../math/order.ts';

export interface FreeCellOptions {
  /** Free cells, 0..8. Default 4. */
  cells?: number;
  /** Tableau columns, 1..16. Default 8. */
  columns?: number;
  /**
   * Your rules let cards come back from the foundations. The dealer never plays
   * that move, so it then never calls a deal unsolvable. Default false.
   */
  returns?: boolean;
}

export type FreeCellGroup = 'tableau' | 'cell' | 'foundation';
export type FreeCellLayout = Layout<FreeCellGroup>;

export interface FreeCellState {
  cols: Columns;
  cells: Uint8Array; // NO_CARD when free
  home: SuitFoundations;
}

/** What a position costs: the sum of these. Lower is nearer to a win. */
export interface FreeCellScore {
  /** A card not home. */
  home: number;
  /** A card above a lower one of its column. */
  above: number;
  /** A card on top of one that could go home next. */
  over: number;
  /** A cell in use. */
  cell: number;
  /** An empty column: off. */
  empty: number;
  /** A card on one that it goes on: off. */
  pair: number;
  /** A King at the foot of a column: off. */
  king: number;
}

// Found by a machine: it changed a few weights at a time, played 2,000 deals
// with them, and kept what took the least searching per win.
const SCORE: FreeCellScore = { home: 12, above: 18, over: 3, cell: 16, empty: 23, pair: 6, king: 18 };
const WEIGHTS: Weights = { score: 1, depth: 5, newest: true, patience: 3_000, tries: 3, shake: 40 };

// Move: kind | from << 4 | to << 9 | count << 14. Undo token: the move, plus
// the card (<< 20) for a move to the foundations (undo may only trust the
// state as play() left it, and slots above a column's length are not).
const T2F = 0; // column top to its foundation
const C2F = 1; // cell to its foundation
const T2T = 2; // `count` cards column to column
const C2T = 3; // cell to column
const T2C = 4; // column top to a free cell
const mv = (kind: number, from: number, to: number, count: number) => kind | (from << 4) | (to << 9) | (count << 14);
const KIND = (m: number) => m & 15;
const FROM = (m: number) => (m >>> 4) & 31;
const TO = (m: number) => (m >>> 9) & 31;
const COUNT = (m: number) => (m >>> 14) & 63;
const CARD = (token: number) => (token >>> 20) & 63;

export function freecell(options: FreeCellOptions = {}): Game<FreeCellState, FreeCellGroup> {
  const CELLS = options.cells ?? 4;
  const COLS = options.columns ?? 8;
  if (!(CELLS >= 0 && CELLS <= 8 && COLS >= 1 && COLS <= 16)) throw new Error('boring-dealer: freecell options out of range');

  const maxMoves = COLS * (COLS - 1) + COLS * 13 + COLS + CELLS * (COLS + 1) + COLS;
  const list = new MoveList(maxMoves);
  const acc: Hash64 = { lo: 0, hi: 1 };

  const game: Game<FreeCellState, FreeCellGroup> = {
    id: CELLS === 4 && COLS === 8 ? 'freecell' : `freecell-${CELLS}c${COLS}`,
    groups: ['tableau', 'cell', 'foundation'],
    complete: !options.returns,
    maxMoves,
    maxStates: 20_000,
    grading: { by: 'search', cuts: [610, 890] },
    search: inWasm(freecellWasm(CELLS, COLS, SCORE, WEIGHTS), BitSearch),
    bits: freecellBits(CELLS, COLS, maxMoves, SCORE),

    /** Round the columns, all face up. */
    ...dealing(pack(), (d) => {
      const tableau = empty(COLS);
      for (let i = 0; i < 52; i++) tableau[i % COLS]!.push(d.next(true));
      return { tableau, cell: empty(CELLS), foundation: empty(4) };
    }),

    load(layout: FreeCellLayout): FreeCellState {
      checkGroups(layout, game.groups);
      const tableau = readGroup(layout, 'tableau', COLS);
      const cells = readGroup(layout, 'cell', CELLS);
      const foundation = readGroup(layout, 'foundation', 4);
      checkPack([...tableau, ...cells, ...foundation], 1);
      const s: FreeCellState = { cols: new Columns(COLS), cells: new Uint8Array(CELLS).fill(NO_CARD), home: new SuitFoundations() };
      s.cols.load(tableau, false);
      cells.forEach((p, i) => {
        if (p.cards.length > 1) throw new Error('boring-dealer: a free cell holds one card');
        if (p.cards.length) s.cells[i] = p.cards[0]!;
      });
      s.home.load(foundation);
      return s;
    },

    moves({ cols, cells, home }, out, at) {
      let freeCells = 0;
      let firstFreeCell = -1;
      for (let i = 0; i < CELLS; i++) {
        if (cells[i] !== NO_CARD) continue;
        freeCells++;
        if (firstFreeCell < 0) firstFreeCell = i;
      }
      const emptyCols = cols.empties();
      const firstEmpty = cols.firstEmpty();
      const most = capacity(freeCells, emptyCols);
      const mostToEmpty = emptyCols > 0 ? capacity(freeCells, emptyCols - 1) : 0;

      // To the foundations (safe ones are forced() and never get here).
      for (let c = 0; c < COLS; c++) {
        const t = cols.top(c);
        if (t !== NO_CARD && home.fits(t)) list.add(mv(T2F, c, 0, 1), 0);
      }
      for (let i = 0; i < CELLS; i++) {
        const t = cells[i]!;
        if (t !== NO_CARD && home.fits(t)) list.add(mv(C2F, i, 0, 1), 0);
      }
      // Cell to column: frees a cell.
      for (let i = 0; i < CELLS; i++) {
        const t = cells[i]!;
        if (t === NO_CARD) continue;
        for (let c = 0; c < COLS; c++) {
          const d = cols.top(c);
          if (d !== NO_CARD && fitsAlternate(t, d)) list.add(mv(C2T, i, c, 1), 10);
        }
        if (firstEmpty >= 0) list.add(mv(C2T, i, firstEmpty, 1), 50 + RANK[t]!);
      }
      // Column to column.
      for (let a = 0; a < COLS; a++) {
        const run = cols.alternateRun(a);
        if (run === 0) continue;
        const n0 = cols.len[a]!;
        const head0 = cols.top(a);
        for (let b = 0; b < COLS; b++) {
          if (b === a) continue;
          const d = cols.top(b);
          if (d === NO_CARD) continue;
          // The run card that fits on d, if any: ranks rise by one going down.
          const k = RANK[d]! - 1 - RANK[head0]!;
          if (k < 0 || k >= run || k + 1 > most) continue;
          if (RED[cols.at(a, n0 - 1 - k)] === RED[d]) continue;
          list.add(mv(T2T, a, b, k + 1), k + 1 === n0 ? 15 : 20 + cols.aboveLowest(a, k + 1));
        }
        if (firstEmpty >= 0) {
          // Every part of the run may go to an empty column, except all of a
          // column that is nothing but the run (that only swaps columns).
          const longest = Math.min(run, mostToEmpty, run === n0 ? run - 1 : run);
          for (let k = longest; k >= 1; k--) list.add(mv(T2T, a, firstEmpty, k), 60 + cols.aboveLowest(a, k));
        }
      }
      // Column top to a free cell.
      if (firstFreeCell >= 0) {
        for (let c = 0; c < COLS; c++) {
          if (cols.len[c] === 0) continue;
          list.add(mv(T2C, c, firstFreeCell, 1), 30 + 4 * cols.aboveLowest(c, 1) + (cols.len[c] === 1 ? 40 : 0));
        }
      }
      return list.writeTo(out, at);
    },

    play({ cols, cells, home }, m) {
      const from = FROM(m);
      const to = TO(m);
      switch (KIND(m)) {
        case T2F: {
          const card = cols.pop(from);
          home.put(card);
          return m | (card << 20);
        }
        case C2F: {
          const card = cells[from]!;
          cells[from] = NO_CARD;
          home.put(card);
          return m | (card << 20);
        }
        case T2T:
          cols.move(from, to, COUNT(m));
          break;
        case C2T:
          cols.push(to, cells[from]!);
          cells[from] = NO_CARD;
          break;
        case T2C:
          cells[to] = cols.pop(from);
          break;
      }
      return m;
    },

    undo({ cols, cells, home }, m) {
      const from = FROM(m);
      const to = TO(m);
      switch (KIND(m)) {
        case T2F:
          cols.push(from, CARD(m));
          home.take(CARD(m));
          break;
        case C2F:
          cells[from] = CARD(m);
          home.take(CARD(m));
          break;
        case T2T:
          cols.move(to, from, COUNT(m));
          break;
        case C2T:
          cells[from] = cols.pop(to);
          break;
        case T2C:
          cols.push(from, cells[to]!);
          cells[to] = NO_CARD;
          break;
      }
    },

    forced({ cols, cells, home }) {
      for (let c = 0; c < COLS; c++) {
        const t = cols.top(c);
        if (t !== NO_CARD && home.fits(t) && home.safe(t)) return mv(T2F, c, 0, 1);
      }
      for (let i = 0; i < CELLS; i++) {
        const t = cells[i]!;
        if (t !== NO_CARD && home.fits(t) && home.safe(t)) return mv(C2F, i, 0, 1);
      }
      return -1;
    },

    won: (s) => s.home.total === 52,

    score({ cols, cells, home }) {
      let sum = SCORE.home * (52 - home.total) + SCORE.above * cols.blocked() - SCORE.empty * cols.empties();
      for (let i = 0; i < CELLS; i++) if (cells[i] !== NO_CARD) sum += SCORE.cell;
      for (let c = 0; c < COLS; c++) {
        const n = cols.len[c]!;
        if (n > 0 && RANK[cols.at(c, 0)] === 13) sum -= SCORE.king;
        for (let i = 0; i < n; i++) {
          if (i > 0 && fitsAlternate(cols.at(c, i), cols.at(c, i - 1))) sum -= SCORE.pair;
          if (home.fits(cols.at(c, i))) sum += SCORE.over * (n - 1 - i);
        }
      }
      return sum;
    },
    weights: WEIGHTS,

    hash({ cols, cells }, out) {
      // Columns are interchangeable, and so are cells; foundations follow from the rest.
      acc.lo = 0;
      acc.hi = 0;
      cols.addKeys(acc);
      for (let i = 0; i < CELLS; i++) addCard(acc, cells[i]!);
      finish(acc, out);
    },

    steps({ cols, cells }, m, out) {
      const from = FROM(m);
      const to = TO(m);
      switch (KIND(m)) {
        case T2F:
          out.push(moveStep(pile('tableau', from), pile('foundation', SUIT[cols.top(from)]!)));
          break;
        case C2F:
          out.push(moveStep(pile('cell', from), pile('foundation', SUIT[cells[from]!]!)));
          break;
        case T2T:
          out.push(moveStep(pile('tableau', from), pile('tableau', to), COUNT(m)));
          break;
        case C2T:
          out.push(moveStep(pile('cell', from), pile('tableau', to)));
          break;
        case T2C:
          out.push(moveStep(pile('tableau', from), pile('cell', to)));
          break;
      }
    },

    dump({ cols, cells, home }) {
      const free = Array.from(cells, (x) => (x === NO_CARD ? '--' : formatCard(x))).join(' ');
      return `${cols.dump()}\ncells: ${free}\nfound: ${Array.from(home.count).join(' ')}`;
    },
  };
  return game;
}
