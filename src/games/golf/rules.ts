// Golf: seven columns of five cards, all face up, a stock, and a foundation
// pile that starts with one card. The top card of a column can go onto the
// foundation when its rank is one away from the foundation's top, with no
// wrap (Ace is low, King high; a Queen goes on a King and a King on a Queen).
// Stock cards go to the foundation one at a time, with no redeal. Won when
// the columns are empty.
//
// Layout: tableau (7 piles of up to 5 cards, bottom first), stock (1 pile,
// the top is the last card), foundation (1 pile, its last card is the top).
//
// A position is exactly: how many cards each column still holds, how many
// stock cards are left, and the rank on top of the foundation. Cards never
// move except off the top of a column, so those numbers are the key. Nothing
// is left out of the rules.
//
// Move: a column 0..6 to play its top card, or DRAW (7). Undo tokens carry
// the move plus the foundation rank before it (<< 8).

import { golfBits } from './bits.ts';
import { BitSearch } from '../../search/bit-search.ts';
import { inWasm } from '../../search/wasm.ts';
import { golfWasm } from './wasm.ts';
import { RANK } from '../../cards/cards.ts';
import { dealing, empty, pack } from '../../cards/deck.ts';
import { checkGroups, checkPack, readGroup, type Layout } from '../../cards/layout.ts';
import { moveStep, pile, type Step } from '../../cards/step.ts';
import type { Game } from '../../game.ts';
import { starved, unmatched, unstarted } from '../../math/bounds.ts';
import { neighbours } from '../../math/build.ts';
import { Columns } from '../../math/columns.ts';
import { fmix, type Hash64 } from '../../math/hash.ts';
import { MoveList } from '../../math/order.ts';

const COLS = 7;
const HEIGHT = 5;
const DRAW = 7;

/** MATCH[r]: bit q set when rank q is one away from foundation rank r. No wrap. */
const MATCH = neighbours(false);

/** Column length code: len[c] * 6^c, so the lengths fit one exact integer. */
const POW = Int32Array.from({ length: COLS }, (_, c) => 6 ** c);

export type GolfGroup = 'tableau' | 'stock' | 'foundation';
export type GolfLayout = Layout<GolfGroup>;

export interface GolfState {
  cols: Columns;
  stock: Uint8Array; // bottom first; the top is stock[stockLen - 1]
  stockLen: number; // stock cards left
  topRank: number; // rank on top of the foundation, 0 if empty
  code: number; // sum of len[c] * 6^c
  gone: number; // cards off the columns
  total: number; // cards on the columns at the start
  inStock: Uint8Array; // cards left in the stock, by rank (index 1..13)
  onTableau: Uint8Array; // cards left in the columns, by rank
}

// Move: column | topRank << 4, the column 0..6 or DRAW, and topRank the
// foundation rank before the move. Undo token: the move, plus the card a
// column play took (<< 8).
const mv = (c: number, topRank: number) => c | (topRank << 4);
const COLUMN = (m: number) => m & 15;
const TOP_RANK = (m: number) => (m >>> 4) & 15;
const CARD = (t: number) => (t >>> 8) & 63;

/** Cards of rank r that could be played just before a column card: on the columns, in the stock, or the foundation top. */
const supply = (s: GolfState, r: number): number => (r < 1 || r > 13 ? 0 : s.onTableau[r]! + s.inStock[r]! + (r === s.topRank ? 1 : 0));

export function golf(): Game<GolfState, GolfGroup> {
  const maxMoves = COLS + 1;
  const list = new MoveList(maxMoves);

  /**
   * True when the position can't be won: the rank-chain bounds (math/bounds),
   * and per card: a predecessor can't be a card beneath it in its own column
   * (played later). Necessary conditions only.
   */
  function dead(s: GolfState): boolean {
    const { cols, onTableau, inStock, topRank } = s;
    if (starved(onTableau, inStock, topRank, false) || unmatched(onTableau, inStock, topRank) || unstarted(onTableau, inStock, topRank)) return true;
    for (let c = 0; c < COLS; c++) {
      for (let i = 1; i < cols.len[c]!; i++) {
        const r = RANK[cols.at(c, i)]!;
        let have = supply(s, r - 1) + supply(s, r + 1);
        for (let j = 0; j < i; j++) {
          const q = RANK[cols.at(c, j)]!;
          if (q === r - 1 || q === r + 1) have--;
        }
        if (have <= 0) return true;
      }
    }
    return false;
  }

  const game: Game<GolfState, GolfGroup> = {
    id: 'golf',
    groups: ['tableau', 'stock', 'foundation'],
    stock: { to: 'foundation', count: 1 },
    maxMoves,
    maxStates: 100_000,
    grading: { by: 'search', cuts: [850, 4_500] },
    search: inWasm(golfWasm, BitSearch),
    bits: golfBits(),

    /** Five rows across the seven columns, face up; one card starts the foundation; 16 to the stock. */
    ...dealing(pack(), (d) => {
      const tableau = empty(COLS);
      for (let row = 0; row < HEIGHT; row++) for (const col of tableau) col.push(d.next(true));
      const foundation = [[d.next(true)]];
      return { tableau, stock: [d.rest(false)], foundation };
    }),

    load(layout: GolfLayout): GolfState {
      checkGroups(layout, game.groups);
      const tableau = readGroup(layout, 'tableau', COLS);
      const stock = readGroup(layout, 'stock', 1)[0]!;
      const foundation = readGroup(layout, 'foundation', 1)[0]!;
      checkPack([...tableau, stock, foundation], 1);
      const s: GolfState = {
        cols: new Columns(COLS),
        stock: new Uint8Array(stock.cards.length),
        stockLen: stock.cards.length,
        topRank: 0,
        code: 0,
        gone: 0,
        total: 0,
        inStock: new Uint8Array(16),
        onTableau: new Uint8Array(16),
      };
      s.cols.load(tableau, false, HEIGHT);
      tableau.forEach((p, c) => {
        s.code += p.cards.length * POW[c]!;
        s.total += p.cards.length;
        for (const x of p.cards) s.onTableau[RANK[x]!]!++;
      });
      s.stock.set(stock.cards);
      for (const x of stock.cards) s.inStock[RANK[x]!]!++;
      if (foundation.cards.length) s.topRank = RANK[foundation.cards[foundation.cards.length - 1]!]!;
      return s;
    },

    moves(s, out, at) {
      const { cols, topRank } = s;
      const want = MATCH[topRank]!;
      for (let c = 0; c < COLS; c++) {
        const len = cols.len[c]!;
        if (len === 0) continue;
        const r = RANK[cols.top(c)]!;
        if (!(want & (1 << r))) continue;
        // Prefer plays that leave the next card playable straight after (a run),
        // then the tallest column.
        let run = 0;
        if (len > 1) {
          const next = RANK[cols.at(c, len - 2)]!;
          if (next === r + 1 || next === r - 1) run = 1;
        }
        list.add(mv(c, topRank), -10 * run - len);
      }
      let n = list.writeTo(out, at);
      if (s.stockLen > 0) out[at + n++] = mv(DRAW, topRank);
      return n;
    },

    play(s, m) {
      const c = COLUMN(m);
      if (c === DRAW) {
        s.topRank = RANK[s.stock[--s.stockLen]!]!;
        s.inStock[s.topRank]!--;
        return m;
      }
      const card = s.cols.pop(c);
      s.code -= POW[c]!;
      s.gone++;
      s.onTableau[RANK[card]!]!--;
      s.topRank = RANK[card]!;
      return m | (card << 8);
    },

    undo(s, m) {
      const c = COLUMN(m);
      if (c === DRAW) {
        s.inStock[RANK[s.stock[s.stockLen++]!]!]!++;
      } else {
        s.cols.push(c, CARD(m));
        s.code += POW[c]!;
        s.gone--;
        s.onTableau[RANK[CARD(m)]!]!++;
      }
      s.topRank = TOP_RANK(m);
    },

    /** With nothing to play, drawing is all there is. */
    forced(s) {
      if (s.stockLen === 0) return -1;
      for (let c = 0; c < COLS; c++) if (s.cols.len[c]! > 0 && MATCH[s.topRank]! & (1 << RANK[s.cols.top(c)]!)) return -1;
      return mv(DRAW, s.topRank);
    },

    dead,

    won: (s) => s.gone === s.total,

    score(s) {
      // Cards still in the columns, and stock cards already drawn.
      // Weights 3:5 beat 1:1, 2:1, 1:2 and 1:3 in a sweep over seeds 1..100 at 30k states.
      return 3 * (s.total - s.gone) + 5 * (s.stock.length - s.stockLen);
    },

    hash(s, out: Hash64) {
      out.lo = (s.code | (s.stockLen << 19) | (s.topRank << 24)) >>> 0;
      out.hi = fmix(out.lo ^ 0x5bd1e995) | 1;
    },

    steps(_, m, out: Step[]) {
      const c = COLUMN(m);
      if (c === DRAW) out.push({ type: 'deal' });
      else out.push(moveStep(pile('tableau', c), pile('foundation')));
    },

    dump(s) {
      return `${s.cols.dump()}\nstock left: ${s.stockLen}\nfoundation rank: ${s.topRank}`;
    },
  };
  return game;
}
