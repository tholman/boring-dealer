// Eight Off: all cards face up, 8 columns of six and 8 free cells, four of them
// taken at the start. Build down in suit, only a King fills an empty column,
// foundations by suit from the Ace. Moves of several cards are limited to what
// single cards through the free cells could do: one more than are free. (An
// empty column takes only a King, so it is no help.)
//
// Layout: tableau (8), cell (8), foundation (4, SUITS order).
//
// Building in suit leaves a card one place to go, the next card of its suit,
// so little is worth trying, and nothing is lost by leaving out the rest:
// - A card that fits on its foundation goes: only the card before it could ever
//   want to land on it, and that one is home. Nor can a card coming back from a
//   foundation help, so an exhausted search is a proof whether or not the host
//   allows it.
// - A card in a cell whose place is open goes there: it frees the cell, and
//   whatever its column does next it can do with one more card and one more cell.
//   Both are forced.
// - The run on top of a column moves whole: onto its place, a King's to an empty
//   column, or all of it into cells. A part of it would only uncover the card
//   that part belongs on.
//
// Search: best-first on score().

import { NO_CARD, RANK, SUIT, formatCard } from '../../cards/cards.ts';
import { dealing, empty, pack } from '../../cards/deck.ts';
import { checkGroups, checkPack, readGroup, type Layout } from '../../cards/layout.ts';
import { moveStep, pile } from '../../cards/step.ts';
import type { Game } from '../../game.ts';
import { Columns } from '../../math/columns.ts';
import { addCard, finish, type Hash64 } from '../../math/hash.ts';
import { SuitFoundations } from '../../math/home.ts';
import { MoveList } from '../../math/order.ts';
import { BitSearch } from '../../search/bit-search.ts';
import { inWasm } from '../../search/wasm.ts';
import { eightOffBits } from './bits.ts';
import { eightOffWasm } from './wasm.ts';

export type EightOffGroup = 'tableau' | 'cell' | 'foundation';
export type EightOffLayout = Layout<EightOffGroup>;

export interface EightOffState {
  cols: Columns;
  cells: Uint8Array; // NO_CARD when free
  home: SuitFoundations;
}

const COLS = 8;
const CELLS = 8;
const KING = 13;

// Move: kind | from << 3 | to << 6 | count << 9, where a run to the cells has a
// bit for each cell it takes instead of `to`. Undo token: the move, plus the
// card (<< 20) for one to the foundations.
const T2F = 0; // column top to its foundation
const C2F = 1; // cell to its foundation
const T2T = 2; // `count` cards column to column
const C2T = 3; // cell to column
const T2C = 4; // the whole run to cells: its top card to the first of them
const KIND = (m: number) => m & 7;
const FROM = (m: number) => (m >>> 3) & 7;
const TO = (m: number) => (m >>> 6) & 7;
const COUNT = (m: number) => (m >>> 9) & 15;
const TAKES = (m: number) => (m >>> 6) & 255;
const CARD = (token: number) => token >>> 20;

export function eightOff(): Game<EightOffState, EightOffGroup> {
  const maxMoves = 32;
  const list = new MoveList(maxMoves);
  const acc: Hash64 = { lo: 0, hi: 1 };

  const game: Game<EightOffState, EightOffGroup> = {
    id: 'eight-off',
    groups: ['tableau', 'cell', 'foundation'],
    maxMoves,
    maxStates: 20_000,
    grading: { by: 'search', cuts: [145, 200] },
    search: inWasm(eightOffWasm, BitSearch),
    bits: eightOffBits(maxMoves),

    /** Round the columns, all face up, and the last four into cells. */
    ...dealing(pack(), (d) => {
      const tableau = empty(COLS);
      const cell = empty(CELLS);
      for (let i = 0; i < 48; i++) tableau[i % COLS]!.push(d.next(true));
      for (let i = 0; i < 4; i++) cell[i]!.push(d.next(true));
      return { tableau, cell, foundation: empty(4) };
    }),

    load(layout: EightOffLayout): EightOffState {
      checkGroups(layout, game.groups);
      const tableau = readGroup(layout, 'tableau', COLS);
      const cells = readGroup(layout, 'cell', CELLS);
      const foundation = readGroup(layout, 'foundation', 4);
      checkPack([...tableau, ...cells, ...foundation], 1);
      const s: EightOffState = { cols: new Columns(COLS), cells: new Uint8Array(CELLS).fill(NO_CARD), home: new SuitFoundations() };
      s.cols.load(tableau, false);
      cells.forEach((p, i) => {
        if (p.cards.length > 1) throw new Error('boring-dealer: a free cell holds one card');
        if (p.cards.length) s.cells[i] = p.cards[0]!;
      });
      s.home.load(foundation);
      return s;
    },

    moves({ cols, cells }, out, at) {
      let free = 0;
      for (let i = 0; i < CELLS; i++) if (cells[i] === NO_CARD) free++;
      const firstEmpty = cols.firstEmpty();
      for (let a = 0; a < COLS; a++) {
        const run = cols.suitRun(a);
        if (run === 0) continue;
        const size = cols.len[a]!;
        const head = cols.at(a, size - run);
        const from = a << 3;
        let to = -1;
        if (RANK[head] === KING) {
          if (run < size) to = firstEmpty;
        } else for (let b = 0; b < COLS; b++) if (cols.top(b) === head + 1) to = b;
        if (to >= 0) {
          if (run <= free + 1) list.add(T2T | from | (to << 6) | (run << 9), RANK[head] === KING ? 20 : 10);
        } else if (run <= free && !(RANK[head] === KING && firstEmpty >= 0)) {
          let takes = 0;
          for (let i = 0, n = run; n > 0; i++) {
            if (cells[i] !== NO_CARD) continue;
            takes |= 1 << i;
            n--;
          }
          list.add(T2C | from | (takes << 6), 30 + 4 * run + cols.aboveLowest(a, run) + (run === size ? 20 : 0));
        }
      }
      if (firstEmpty >= 0) {
        for (let i = 0; i < CELLS; i++) if (RANK[cells[i]!] === KING) list.add(C2T | (i << 3) | (firstEmpty << 6), 25);
      }
      return list.writeTo(out, at);
    },

    play({ cols, cells, home }, m) {
      const from = FROM(m);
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
          cols.move(from, TO(m), COUNT(m));
          break;
        case C2T:
          cols.push(TO(m), cells[from]!);
          cells[from] = NO_CARD;
          break;
        case T2C:
          for (let i = 0; i < CELLS; i++) if (TAKES(m) & (1 << i)) cells[i] = cols.pop(from);
          break;
      }
      return m;
    },

    undo({ cols, cells, home }, m) {
      const from = FROM(m);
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
          cols.move(TO(m), from, COUNT(m));
          break;
        case C2T:
          cells[from] = cols.pop(TO(m));
          break;
        case T2C:
          for (let i = CELLS - 1; i >= 0; i--) {
            if (!(TAKES(m) & (1 << i))) continue;
            cols.push(from, cells[i]!);
            cells[i] = NO_CARD;
          }
          break;
      }
    },

    forced({ cols, cells, home }) {
      for (let c = 0; c < COLS; c++) {
        const t = cols.top(c);
        if (t !== NO_CARD && home.fits(t)) return T2F | (c << 3);
      }
      for (let i = 0; i < CELLS; i++) {
        const t = cells[i]!;
        if (t !== NO_CARD && home.fits(t)) return C2F | (i << 3);
      }
      for (let i = 0; i < CELLS; i++) {
        const t = cells[i]!;
        if (t === NO_CARD || RANK[t] === KING) continue;
        for (let c = 0; c < COLS; c++) if (cols.top(c) === t + 1) return C2T | (i << 3) | (c << 6);
      }
      return -1;
    },

    won: (s) => s.home.total === 52,

    score({ cols, cells, home }) {
      let used = 0;
      for (let i = 0; i < CELLS; i++) if (cells[i] !== NO_CARD) used++;
      return 52 - home.total + 2 * (cols.blocked() + used - cols.empties());
    },

    // Tuned on deals 1-2,000 at 20k states: 1,999 won and the other lost, in 285 states each;
    // of 20,000 others 19,983 won, 16 were proven lost and one gave up. Weighing in the depth takes more.
    weights: { score: 1, depth: 0, newest: true },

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
      const a = pile('tableau', from);
      switch (KIND(m)) {
        case T2F:
          out.push(moveStep(a, pile('foundation', SUIT[cols.top(from)]!)));
          break;
        case C2F:
          out.push(moveStep(pile('cell', from), pile('foundation', SUIT[cells[from]!]!)));
          break;
        case T2T:
          out.push(moveStep(a, pile('tableau', TO(m)), COUNT(m)));
          break;
        case C2T:
          out.push(moveStep(pile('cell', from), pile('tableau', TO(m))));
          break;
        case T2C:
          for (let i = 0; i < CELLS; i++) if (TAKES(m) & (1 << i)) out.push(moveStep(a, pile('cell', i)));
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
