// TriPeaks: three peaks of 1 + 2 + 3 cards over a shared row of ten, 28 cards
// in all, a stock, and a waste that starts with one card. A peak card can be
// played onto the waste when it is uncovered (both cards below it are gone,
// or it is in the bottom row) and its rank is one away from the waste top,
// with King and Ace adjacent. Stock cards go to the waste one at a time, with
// no redeal. Won when the peaks are empty.
//
// Layout: tableau (28 piles of 0..1 cards, row-major: 1,2,3 per peak row then
// the bottom 10, as card.toys' PEAK_IDS), stock (1 pile, top is the last
// card), foundation (1 pile, the waste; its last card is the top). Which
// cards are face down is read from the geometry, not from the layout.
//
// A position is exactly: which peak cards are gone, how many stock cards are
// left, and the rank on top of the waste. Nothing else changes the future,
// so that triple is the key. Nothing is left out of the rules.
//
// Move: a peak index 0..27 to play that card, or DRAW (28). Undo tokens carry
// the move plus the waste rank before it (<< 8).

import { tripeaksBits } from './bits.ts';
import { BitSearch } from '../../search/bit-search.ts';
import { inWasm } from '../../search/wasm.ts';
import { tripeaksWasm } from './wasm.ts';
import { NO_CARD, RANK, formatCard, type Card } from '../../cards/cards.ts';
import { dealing, pack } from '../../cards/deck.ts';
import { checkGroups, checkPack, readGroup, type Layout } from '../../cards/layout.ts';
import { moveStep, pile, type Step } from '../../cards/step.ts';
import type { Game } from '../../game.ts';
import { starved } from '../../math/bounds.ts';
import { neighbours } from '../../math/build.ts';
import { fmix, type Hash64 } from '../../math/hash.ts';
import { MoveList } from '../../math/order.ts';

const PEAK = 28;
const DRAW = 28;

// Row r of the geometry: the two cards below each card (as card.toys' COVERS).
const COVER_A = new Int8Array(PEAK).fill(-1);
const COVER_B = new Int8Array(PEAK).fill(-1);
{
  const set = (i: number, a: number, b: number) => {
    COVER_A[i] = a;
    COVER_B[i] = b;
  };
  set(0, 3, 4);
  set(1, 5, 6);
  set(2, 7, 8);
  // row 2 (3..8) over row 3 (9..17)
  set(3, 9, 10);
  set(4, 10, 11);
  set(5, 12, 13);
  set(6, 13, 14);
  set(7, 15, 16);
  set(8, 16, 17);
  // row 3 (9..17) over the bottom row (18..27)
  for (let i = 0; i < 9; i++) set(9 + i, 18 + i, 19 + i);
}
const COVER_MASK = new Int32Array(PEAK);
const PARENT_A = new Int8Array(PEAK).fill(-1);
const PARENT_B = new Int8Array(PEAK).fill(-1);
for (let i = 0; i < PEAK; i++) {
  if (COVER_A[i]! < 0) continue;
  COVER_MASK[i] = (1 << COVER_A[i]!) | (1 << COVER_B[i]!);
  for (const c of [COVER_A[i]!, COVER_B[i]!]) {
    if (PARENT_A[c]! < 0) PARENT_A[c] = i;
    else PARENT_B[c] = i;
  }
}
const ROW = (i: number) => (i < 3 ? 0 : i < 9 ? 1 : i < 18 ? 2 : 3);

/** MATCH[r]: bit q set when rank q is one away from waste rank r (K and A adjacent). */
const MATCH = neighbours(true);

export type TriPeaksGroup = 'tableau' | 'stock' | 'foundation';
export type TriPeaksLayout = Layout<TriPeaksGroup>;

export interface TriPeaksState {
  card: Uint8Array; // the card at each peak position
  stock: Uint8Array; // bottom first; the top is stock[stockLen - 1]
  stockLen: number; // stock cards left
  removed: number; // bit i set: peak i is gone
  gone: number; // peak cards played
  wasteRank: number; // rank on top of the waste, 0 if empty
  inStock: Uint8Array; // cards left in the stock, by rank (index 1..13)
  onPeaks: Uint8Array; // peak cards left, by rank
}

// Move: peak | wasteRank << 8, the peak 0..27 or DRAW. It is its own undo
// token: wasteRank is the waste rank before the move.
const mv = (i: number, wasteRank: number) => i | (wasteRank << 8);
const PEAK_OF = (m: number) => m & 255;
const WASTE_RANK = (m: number) => m >>> 8;

export function tripeaks(): Game<TriPeaksState, TriPeaksGroup> {
  const maxMoves = PEAK + 1;
  const list = new MoveList(maxMoves);
  const FULL = (1 << PEAK) - 1;

  const game: Game<TriPeaksState, TriPeaksGroup> = {
    id: 'tripeaks',
    groups: ['tableau', 'stock', 'foundation'],
    stock: { to: 'foundation', count: 1 },
    maxMoves,
    maxStates: 30_000,
    grading: { by: 'player', cuts: [0.75, 0.925] },
    search: inWasm(tripeaksWasm, BitSearch),
    bits: tripeaksBits(COVER_MASK, ROW),

    /** The peaks in order, 18 face down then 10 face up; one card starts the foundation; 23 to the stock. */
    ...dealing(pack(), (d) => {
      const tableau = Array.from({ length: PEAK }, (_, i) => [d.next(i >= 18)]);
      const foundation = [[d.next(true)]];
      return { tableau, stock: [d.rest(false)], foundation };
    }),

    load(layout: TriPeaksLayout): TriPeaksState {
      checkGroups(layout, game.groups);
      const tableau = readGroup(layout, 'tableau', PEAK);
      const stock = readGroup(layout, 'stock', 1);
      const found = readGroup(layout, 'foundation', 1);
      checkPack([...tableau, ...stock, ...found], 1);
      const s: TriPeaksState = {
        card: new Uint8Array(PEAK).fill(NO_CARD),
        stock: new Uint8Array(stock[0]!.cards.length),
        stockLen: stock[0]!.cards.length,
        removed: 0,
        gone: 0,
        wasteRank: 0,
        inStock: new Uint8Array(16),
        onPeaks: new Uint8Array(16),
      };
      tableau.forEach((p, i) => {
        if (p.cards.length > 1) throw new Error('boring-dealer: a peak position holds one card');
        if (p.cards.length) {
          s.card[i] = p.cards[0]!;
          s.onPeaks[RANK[p.cards[0]!]!]!++;
        } else {
          s.removed |= 1 << i;
          s.gone++;
        }
      });
      s.stock.set(stock[0]!.cards);
      for (const c of stock[0]!.cards) s.inStock[RANK[c]!]!++;
      const f = found[0]!.cards;
      if (f.length) s.wasteRank = RANK[f[f.length - 1]!]!;
      return s;
    },

    moves(s, out, at) {
      const rem = s.removed;
      const want = MATCH[s.wasteRank]!;
      for (let i = 0; i < PEAK; i++) {
        if (rem & (1 << i)) continue;
        const cm = COVER_MASK[i]!;
        if ((rem & cm) !== cm) continue;
        if (!(want & (1 << RANK[s.card[i]!]!))) continue;
        // Prefer plays that uncover the most, then the upper rows.
        const bit = rem | (1 << i);
        let free = 0;
        const a = PARENT_A[i]!;
        if (a >= 0 && (bit & COVER_MASK[a]!) === COVER_MASK[a]!) free++;
        const b = PARENT_B[i]!;
        if (b >= 0 && (bit & COVER_MASK[b]!) === COVER_MASK[b]!) free++;
        list.add(mv(i, s.wasteRank), -10 * free + ROW(i));
      }
      let n = list.writeTo(out, at);
      if (s.stockLen > 0) out[at + n++] = mv(DRAW, s.wasteRank);
      return n;
    },

    play(s, m) {
      const i = PEAK_OF(m);
      if (i === DRAW) {
        s.wasteRank = RANK[s.stock[--s.stockLen]!]!;
        s.inStock[s.wasteRank]!--;
      } else {
        s.removed |= 1 << i;
        s.gone++;
        s.onPeaks[RANK[s.card[i]!]!]!--;
        s.wasteRank = RANK[s.card[i]!]!;
      }
      return m;
    },

    undo(s, m) {
      const i = PEAK_OF(m);
      if (i === DRAW) {
        s.inStock[RANK[s.stock[s.stockLen++]!]!]!++;
      } else {
        s.removed &= ~(1 << i);
        s.gone--;
        s.onPeaks[RANK[s.card[i]!]!]!++;
      }
      s.wasteRank = WASTE_RANK(m);
    },

    dead: (s) => starved(s.onPeaks, s.inStock, s.wasteRank, true),

    won: (s) => s.gone === PEAK,

    score(s) {
      // Cards still on the peaks, stock cards drawn, and 5 for a peak still standing: finish one before the next.
      // That 5 takes a quarter less searching (4 to 17 all do); the two others are best at 1:1.
      let standing = 0;
      for (let i = 0; i < 3; i++) if (!(s.removed & (1 << i))) standing++;
      return PEAK - s.gone + s.stock.length - s.stockLen + 5 * standing;
    },

    hash(s, out: Hash64) {
      out.lo = s.removed & FULL;
      out.hi = fmix((((s.stockLen << 4) | s.wasteRank) << 1) | 1);
    },

    steps(_, m, out: Step[]) {
      const i = PEAK_OF(m);
      if (i === DRAW) out.push({ type: 'deal' });
      else out.push(moveStep(pile('tableau', i), pile('foundation')));
    },

    dump(s) {
      const peaks = [];
      for (let i = 0; i < PEAK; i++) peaks.push((s.removed & (1 << i) ? '--' : formatCard(s.card[i]! as Card)).padStart(3));
      const rows = [peaks.slice(0, 3), peaks.slice(3, 9), peaks.slice(9, 18), peaks.slice(18)].map((r) => r.join(' '));
      return `${rows.join('\n')}\nstock left: ${s.stockLen}\nwaste rank: ${s.wasteRank}`;
    },
  };
  return game;
}
