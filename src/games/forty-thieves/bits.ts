// Forty Thieves packed, the way Spider is (bits/spider.ts): every different
// column the search meets is written down once, as runs, in a dictionary, and
// a position holds its number there. The waste is a pile in a dictionary of
// its own: cards only ever leave its top or come onto it, and two wastes that
// look alike get one number even when they hold different copies of a card.
//
// The same few questions are asked of every column: is its top card this
// one, is that one's place free? So a set of cards is two integers, spades
// and hearts in the first, diamonds and clubs in the second, 13 bits a suit,
// and each column's sets are kept with it: a question about all ten columns is
// an AND. The stock is asked the other way round: each column knows where in
// the stock the cards it could take are.
//
// Words: the ten columns | the waste | cards in the stock, cards home << 8 |
// per suit, its two foundations' heights, 4 bits each, the lower one first |
// the next card of each foundation, a byte each, which only says which of
// them a card goes to. The key is the columns in order of size, the waste and
// the stock; the foundations follow from those.

import { NO_CARD, RANK, SUIT } from '../../cards/cards.ts';
import type { FortyThievesState } from './rules.ts';
import { MoveList } from '../../math/order.ts';
import type { BitGame } from '../../bit-game.ts';
import { highBit, lowBit, setByte } from '../../bits/words.ts';
import { EMPTY, KEY_WORDS, Piles, columnsKey, longer } from '../../bits/piles.ts';

const COLS = 10;
const DECK = 104;
const STOCK_MAX = 64; // stock places are bits of two integers
const WASTE = 10;
const REST = 11;
const ONE_HOME = 1 << 8;
const STOCK = ONE_HOME - 1;
const HEIGHTS = 12;
const NEXT = 13;
const WORDS = 15;

// The byte of a foundation that no numbered card goes to next.
const UNSTARTED = 0x7f; // takes any Ace
const FULL = 0x7e;

// Moves: kind | from << 3 | to << 7 | count << 11, as in the game.
const T2F = 0;
const W2F = 1;
const T2T = 2;
const W2T = 3;
const S2F = 4;
const S2T = 5;
const FROM = 3;
const TO = 7;
const ONE = 1 << 11;

/** A pile's code: the highest card of its top run | its length << LENGTH. */
const LENGTH = 6;

// What is known of a column, FACTS integers each. A set of cards is a pair.
const FACTS = 16;
const FACTS_SHIFT = 4;
const TOP = 0; // the top card, or NO_CARD
const RUN = 1; // cards in its run
const VALUE = 2; // its part of the score
const LOW = 3; // the lowest rank in the column
const TOP_SET = 4; // the top card
const HOSTS_SET = 8; // the cards that it, or part of it, would go onto
const WANTS = 10; // stock places of the cards that would go onto it

/** Card c as a set, IN[0][c] and IN[1][c]; NO_CARD is in neither. */
const IN = [0, 1].map((half) => Int32Array.from({ length: 256 }, (_, c) => (c < 52 && c >= half * 26 && c < half * 26 + 26 ? 1 << (c - half * 26) : 0)));
const IN_A = IN[0]!;
const IN_B = IN[1]!;
/** By a suit's two heights: the ranks its foundations take next, and the one no card can still want. */
const FITS = Int32Array.from({ length: 256 }, (_, h) => ((1 << (h & 15)) | (1 << (h >> 4))) & 0x1fff);
const SAFE = Int32Array.from({ length: 256 }, (_, h) => (1 << (h & 15)) & 0x1fff);
/** By a height: the ranks a foundation holds. */
const HELD = Int32Array.from({ length: 16 }, (_, h) => ((1 << h) - 1) & 0x1fff);
/** Of a pair of suits. */
const ACES = 1 | (1 << 13);
const NOT_ACES = ~ACES;
const NOT_KINGS = ~((1 << 12) | (1 << 25));

/** `from`, and every card of `through` that follows one there up its suit without a gap. */
function upward(from: number, through: number): number {
  from |= through & (from << 1);
  through &= through << 1;
  from |= through & (from << 2);
  through &= through << 2;
  from |= through & (from << 4);
  through &= through << 4;
  return from | (through & (from << 8));
}
/** The same, down the suit. */
function downward(from: number, through: number): number {
  from |= through & (from >> 1);
  through &= through >> 1;
  from |= through & (from >> 2);
  through &= through >> 2;
  from |= through & (from >> 4);
  through &= through >> 4;
  return from | (through & (from >> 8));
}

/** The card that `card` goes onto, or NO_CARD. */
const HOST = Uint8Array.from({ length: 256 }, (_, c) => (c < 52 && RANK[c] !== 13 ? c + 1 : NO_CARD));

export interface FortyThievesTuning {
  score: { home: number; blocked: number; buried: number; seam: number; empty: number };
  order: {
    home: number; waste: number; stockHome: number; stockCol: number; whole: number;
    run: number; emptyWaste: number; empty: number;
  };
}

export function fortyThievesBits(maxMoves: number, { score: W, order: P }: FortyThievesTuning): BitGame<FortyThievesState> {
  const list = new MoveList(maxMoves);
  // Fixed for a deal.
  const stock = new Uint8Array(STOCK_MAX);
  const placeA = new Int32Array(64); // stock places 0..31 of a card, by suit << 4 | rank - 1
  const placeB = new Int32Array(64); // 32..63
  const place = (card: number) => (SUIT[card]! << 4) | (RANK[card]! - 1);
  // By the stock's length: its cards, and those it has two of. A pair each.
  const stocked = new Int32Array((STOCK_MAX + 1) * 2);
  const doubled = new Int32Array((STOCK_MAX + 1) * 2);
  // dead(): where it has got to in each column.
  const pileAt = new Int32Array(COLS);
  const cardAt = new Int32Array(COLS);
  // The dictionaries, and per column and per waste in them:
  const piles = new Piles();
  let facts = new Int32Array(FACTS << 12);
  const wastes = new Piles();
  let depth = new Int32Array(1 << 12);

  function find(under: number, code: number): number {
    const fresh = piles.size;
    const id = piles.find(under, code);
    if (id === fresh) describe(id, under, code);
    return id;
  }

  /** Fills in the facts of a column met for the first time. */
  function describe(id: number, under: number, code: number): void {
    const at = id << FACTS_SHIFT;
    if (at >= facts.length) facts = longer(facts, at * 2);
    const below = under << FACTS_SHIFT;
    const high = code & 63;
    const run = code >> LENGTH;
    const top = high - run + 1;
    const low = under === EMPTY ? 14 : facts[below + LOW]!;
    facts[at + TOP] = top;
    facts[at + RUN] = run;
    // Of the new run, the cards above the lowest one under it are blocking it.
    facts[at + VALUE] =
      (under === EMPTY ? 0 : facts[below + VALUE]! + W.seam) + W.blocked * Math.max(0, RANK[high]! - Math.max(low, RANK[top]! - 1));
    facts[at + LOW] = Math.min(low, RANK[top]!);
    facts[at + TOP_SET] = IN_A[top]!;
    facts[at + TOP_SET + 1] = IN_B[top]!;
    const host = HOST[high]!;
    let a = IN_A[host]!;
    let b = IN_B[host]!;
    for (let c = top + 1; c <= high; c++) {
      a |= IN_A[c]!;
      b |= IN_B[c]!;
    }
    facts[at + HOSTS_SET] = a;
    facts[at + HOSTS_SET + 1] = b;
    const wants = RANK[top] === 1 ? -1 : place(top - 1);
    facts[at + WANTS] = wants < 0 ? 0 : placeA[wants]!;
    facts[at + WANTS + 1] = wants < 0 ? 0 : placeB[wants]!;
  }

  /** Column `on` with `n` more cards, `high` and down from it in suit. */
  function put(on: number, high: number, n: number): number {
    if (on !== EMPTY && facts[(on << FACTS_SHIFT) + TOP] === HOST[high]) {
      return find(piles.under[on]!, piles.code[on]! + (n << LENGTH));
    }
    return find(on, high | (n << LENGTH));
  }

  /** Column `id` without its top `n` cards, all of one run. */
  function take(id: number, n: number): number {
    const code = piles.code[id]!;
    const under = piles.under[id]!;
    return code >> LENGTH === n ? under : find(under, code - (n << LENGTH));
  }

  function toWaste(waste: number, card: number): number {
    const fresh = wastes.size;
    const id = wastes.find(waste, card);
    if (id === fresh) {
      if (id >= depth.length) depth = longer(depth, id * 2);
      depth[id] = depth[waste]! + 1;
    }
    return id;
  }

  const wasteTop = (waste: number) => (waste === EMPTY ? NO_CARD : wastes.code[waste]!);
  const topOf = (id: number) => facts[(id << FACTS_SHIFT) + TOP]!;

  /** The first foundation `card` could go to. There must be one. */
  function foundationFor(p: Int32Array, q: number, card: number): number {
    const next = (RANK[card] === 1 ? UNSTARTED : card) * 0x01010101;
    // The lowest byte that matches is the lowest that this turns to 0x80.
    let x = p[q + NEXT]! ^ next;
    x = (x - 0x01010101) & ~x & 0x80808080;
    if (x !== 0) return lowBit(x) >> 3;
    x = p[q + NEXT + 1]! ^ next;
    x = (x - 0x01010101) & ~x & 0x80808080;
    return 4 + (lowBit(x) >> 3);
  }

  function sendHome(p: Int32Array, q: number, f: number, card: number): void {
    const rank = RANK[card]!;
    setByte(p, q + NEXT, f, rank === 13 ? FULL : card + 1);
    const shift = SUIT[card]! << 3;
    // The higher of the two, when it fits there: the lower one stays the lower.
    p[q + HEIGHTS]! += ((p[q + HEIGHTS]! >>> (shift + 4)) & 15) === rank - 1 ? 1 << (shift + 4) : 1 << shift;
    p[q + REST]! += ONE_HOME;
  }

  // moves(), forced() and score() read `facts` through a local: it is replaced
  // when it grows, so the compiler would otherwise fetch it again at each use.
  return {
    words: WORDS,
    keyWords: KEY_WORDS + 1,

    load(s, p, q) {
      const { cols } = s;
      if (s.stockLen > STOCK_MAX) return false;
      stock.set(s.stock.subarray(0, s.stockLen));
      placeA.fill(0);
      placeB.fill(0);
      for (let i = 0; i < s.stockLen; i++) (i < 32 ? placeA : placeB)[place(stock[i]!)]! |= 1 << i;
      for (let i = 0; i < s.stockLen; i++) {
        for (let half = 0; half < 2; half++) {
          const x = IN[half]![stock[i]!]!;
          const at = i * 2 + half;
          stocked[at + 2] = stocked[at]! | x;
          doubled[at + 2] = doubled[at]! | (stocked[at]! & x);
        }
      }

      piles.clear();
      facts.fill(0, 0, FACTS);
      facts[TOP] = NO_CARD;
      facts[VALUE] = -W.empty;
      for (let c = 0; c < COLS; c++) {
        let id = EMPTY;
        for (let i = 0; i < cols.len[c]!; i++) id = put(id, cols.at(c, i), 1);
        p[q + c] = id;
      }
      wastes.clear();
      depth[EMPTY] = 0;
      p[q + WASTE] = EMPTY;
      for (let i = 0; i < s.wasteLen; i++) p[q + WASTE] = toWaste(p[q + WASTE]!, s.waste[i]!);
      p[q + REST] = s.stockLen | (s.homeTotal * ONE_HOME);

      p[q + HEIGHTS] = 0;
      p[q + NEXT] = p[q + NEXT + 1] = 0;
      for (let f = 0; f < s.height.length; f++) {
        const height = s.height[f]!;
        const suit = s.suit[f]!;
        setByte(p, q + NEXT, f, height === 0 ? UNSTARTED : height === 13 ? FULL : suit * 13 + height);
        if (height === 0) continue;
        const shift = suit << 3;
        const other = (p[q + HEIGHTS]! >>> (shift + 4)) & 15;
        p[q + HEIGHTS]! &= ~(255 << shift);
        p[q + HEIGHTS]! |= (Math.min(height, other) | (Math.max(height, other) << 4)) << shift;
      }
      return true;
    },

    moves(p, q, out, at, brief) {
      const known = facts;
      const heights = p[q + HEIGHTS]!;
      const fitsA = FITS[heights & 255]! | (FITS[(heights >>> 8) & 255]! << 13);
      const fitsB = FITS[(heights >>> 16) & 255]! | (FITS[heights >>> 24]! << 13);
      const fits = (card: number) => ((IN_A[card]! & fitsA) | (IN_B[card]! & fitsB)) !== 0;
      let topsA = 0;
      let topsB = 0;
      let wantA = 0; // stock places of cards with somewhere to go
      let wantB = 0;
      let empties = 0;
      let firstEmpty = -1;
      for (let c = 0; c < COLS; c++) {
        const id = p[q + c]!;
        if (id === EMPTY) {
          if (firstEmpty < 0) firstEmpty = c;
          empties++;
          continue;
        }
        const x = id << FACTS_SHIFT;
        topsA |= known[x + TOP_SET]!;
        topsB |= known[x + TOP_SET + 1]!;
        wantA |= known[x + WANTS]!;
        wantB |= known[x + WANTS + 1]!;
        const top = known[x + TOP]!;
        if (fits(top)) list.add(T2F | (c << FROM) | (foundationFor(p, q, top) << TO) | ONE, P.home);
      }
      const hosted = (card: number) => ((IN_A[HOST[card]!]! & topsA) | (IN_B[HOST[card]!]! & topsB)) !== 0;

      const goes = (card: number) => fits(card) || hosted(card); // has it somewhere to go?

      const w = wasteTop(p[q + WASTE]!);
      if (w !== NO_CARD) {
        if (fits(w)) list.add(W2F | (foundationFor(p, q, w) << TO) | ONE, P.home);
        if (hosted(w)) for (let c = 0; c < COLS; c++) if (known[(p[q + c]! << FACTS_SHIFT) + TOP]! === w + 1) list.add(W2T | (c << TO) | ONE, P.waste);
        if (firstEmpty >= 0) list.add(W2T | (firstEmpty << TO) | ONE, P.emptyWaste);
      }

      const toLive = 1 << empties; // longest run onto a card
      const toEmpty = toLive >> 1;
      for (let a = 0; a < COLS; a++) {
        const id = p[q + a]!;
        if (id === EMPTY) continue;
        const x = id << FACTS_SHIFT;
        const run = known[x + RUN]!;
        const alone = piles.under[id] === EMPTY; // the run is the whole column
        if (((known[x + HOSTS_SET]! & topsA) | (known[x + HOSTS_SET + 1]! & topsB)) !== 0) {
          const top = known[x + TOP]!;
          const suit = SUIT[top];
          for (let b = 0; b < COLS; b++) {
            const d = known[(p[q + b]! << FACTS_SHIFT) + TOP]!;
            const k = d - top;
            if (k < 1 || k > run || k > toLive || SUIT[d] !== suit) continue;
            if (k < run && brief && !goes(top + k)) continue; // no use taking a run apart
            list.add(T2T | (a << FROM) | (b << TO) | (k * ONE), k === run && alone ? P.whole : P.run);
          }
        }
        if (firstEmpty < 0) continue;
        for (let k = Math.min(alone ? run - 1 : run, toEmpty); k >= 1; k--) {
          if (brief) {
            // Only for the sake of the card under them.
            const y = k < run ? known[x + TOP]! + k : topOf(piles.under[id]!);
            if (!goes(y) && !(k === run && RANK[y] !== 1 && y - 1 === w)) continue;
          }
          list.add(T2T | (a << FROM) | (firstEmpty << TO) | (k * ONE), P.empty + 1);
        }
      }

      // The stock, from its top down: only the places of cards that go somewhere.
      const stockLen = p[q + REST]! & STOCK;
      if (stockLen > 0) {
        const anywhere = empties > 0;
        if (anywhere) wantA = wantB = -1;
        for (let suit = 0; suit < 4; suit++) {
          const h = heights >>> (suit << 3);
          const lower = (suit << 4) | (h & 15);
          const higher = (suit << 4) | ((h >>> 4) & 15);
          wantA |= placeA[lower]! | placeA[higher]!;
          wantB |= placeB[lower]! | placeB[higher]!;
        }
        if (stockLen <= 32) wantB = 0;
        else if (stockLen < 64) wantB &= (1 << (stockLen - 32)) - 1;
        if (stockLen < 32) wantA &= (1 << stockLen) - 1;
        while ((wantA | wantB) !== 0) {
          let i: number;
          if (wantB !== 0) {
            i = 63 - Math.clz32(wantB);
            wantB ^= 1 << i;
          } else {
            i = highBit(wantA);
            wantA ^= 1 << i;
          }
          const card = stock[i]!;
          const k = stockLen - i;
          if (fits(card)) {
            list.add(S2F | (foundationFor(p, q, card) << TO) | (k * ONE), P.stockHome + k);
            // Safe there: no reason to draw past it.
            if ((SAFE[(heights >>> (SUIT[card]! << 3)) & 255]! >> (RANK[card]! - 1)) & 1) break;
          }
          if (hosted(card)) {
            for (let c = 0; c < COLS; c++) if (known[(p[q + c]! << FACTS_SHIFT) + TOP]! === card + 1) list.add(S2T | (c << TO) | (k * ONE), P.stockCol + k);
          }
          const taken = () => RANK[card] === 13 || (RANK[card] !== 1 && ((IN_A[card - 1]! & topsA) | (IN_B[card - 1]! & topsB)) !== 0);
          if (anywhere && (!brief || k === 1 || taken())) list.add(S2T | (firstEmpty << TO) | (k * ONE), P.emptyWaste + k);
        }
      }
      return list.writeTo(out, at);
    },

    play(p, q, m) {
      const from = q + ((m >> FROM) & 15);
      const f = (m >> TO) & 15;
      const to = q + f;
      const n = m >> 11;
      switch (m & 7) {
        case T2F: {
          const id = p[from]!;
          p[from] = take(id, 1);
          sendHome(p, q, f, topOf(id));
          return;
        }
        case T2T: {
          const id = p[from]!;
          p[from] = take(id, n);
          p[to] = put(p[to]!, topOf(id) + n - 1, n);
          return;
        }
        case W2F:
        case W2T: {
          const waste = p[q + WASTE]!;
          const card = wasteTop(waste);
          p[q + WASTE] = wastes.under[waste]!;
          if ((m & 7) === W2F) sendHome(p, q, f, card);
          else p[to] = put(p[to]!, card, 1);
          return;
        }
        default: {
          const top = (p[q + REST]! & STOCK) - 1;
          let waste = p[q + WASTE]!;
          for (let i = top; i > top - n + 1; i--) waste = toWaste(waste, stock[i]!);
          p[q + WASTE] = waste;
          p[q + REST]! -= n;
          const card = stock[top - n + 1]!;
          if ((m & 7) === S2F) sendHome(p, q, f, card);
          else p[to] = put(p[to]!, card, 1);
        }
      }
    },

    forced(p, q) {
      const known = facts;
      const heights = p[q + HEIGHTS]!;
      const safeA = SAFE[heights & 255]! | (SAFE[(heights >>> 8) & 255]! << 13);
      const safeB = SAFE[(heights >>> 16) & 255]! | (SAFE[heights >>> 24]! << 13);
      let topsA = 0;
      let topsB = 0;
      for (let c = 0; c < COLS; c++) {
        const x = p[q + c]! << FACTS_SHIFT;
        topsA |= known[x + TOP_SET]!;
        topsB |= known[x + TOP_SET + 1]!;
      }
      const w = wasteTop(p[q + WASTE]!);
      const stockLen = p[q + REST]! & STOCK;
      const x = stockLen > 0 ? stock[stockLen - 1]! : NO_CARD;
      // Safe plays home: a column's top card, the waste's, the stock's.
      if (((topsA & safeA) | (topsB & safeB)) !== 0) {
        for (let c = 0; c < COLS; c++) {
          const top = known[(p[q + c]! << FACTS_SHIFT) + TOP]!;
          if (((IN_A[top]! & safeA) | (IN_B[top]! & safeB)) !== 0) return T2F | (c << FROM) | (foundationFor(p, q, top) << TO) | ONE;
        }
      }
      if (((IN_A[w]! & safeA) | (IN_B[w]! & safeB)) !== 0) return W2F | (foundationFor(p, q, w) << TO) | ONE;
      if (((IN_A[x]! & safeA) | (IN_B[x]! & safeB)) !== 0) return S2F | (foundationFor(p, q, x) << TO) | ONE;
      return -1;
    },

    won: (p, q) => p[q + REST]! >= DECK * ONE_HOME,

    // No column can ever be emptied. Frees cards one after another, never
    // taking a card away from where it was, until no more come free.
    dead(p, q) {
      const known = facts;
      // The cards that may lie on top of a column.
      let openA = 0;
      let openB = 0;
      for (let c = 0; c < COLS; c++) {
        const id = p[q + c]!;
        if (id === EMPTY) return false;
        const x = id << FACTS_SHIFT;
        pileAt[c] = id;
        cardAt[c] = known[x + TOP]!;
        openA |= known[x + TOP_SET]!;
        openB |= known[x + TOP_SET + 1]!;
      }
      const heights = p[q + HEIGHTS]!;
      const homeA = HELD[(heights >>> 4) & 15]! | (HELD[(heights >>> 12) & 15]! << 13);
      const homeB = HELD[(heights >>> 20) & 15]! | (HELD[heights >>> 28]! << 13);
      const at = (p[q + REST]! & STOCK) << 1;
      // Free, or home for `one` and `two`: any copy of a card, and both.
      let freeA = stocked[at]!;
      let freeB = stocked[at + 1]!;
      let oneA = homeA | freeA;
      let oneB = homeB | freeB;
      let twoA = HELD[heights & 15]! | (HELD[(heights >>> 8) & 15]! << 13) | doubled[at]! | (homeA & freeA);
      let twoB = HELD[(heights >>> 16) & 15]! | (HELD[(heights >>> 24) & 15]! << 13) | doubled[at + 1]! | (homeB & freeB);
      const free = (c: number) => {
        const a = IN_A[c]!;
        const b = IN_B[c]!;
        twoA |= oneA & a;
        twoB |= oneB & b;
        oneA |= a;
        oneB |= b;
        freeA |= a;
        freeB |= b;
      };
      for (let c = 0; c < COLS; c++) free(cardAt[c]!);
      let waste = p[q + WASTE]!;
      if (waste !== EMPTY) free(wasteTop(waste));
      for (let more = true; more; ) {
        more = false;
        openA = downward(openA, freeA & NOT_KINGS);
        openB = downward(openB, freeB & NOT_KINGS);
        // To a foundation: the second copy needs both of each card below it.
        const goA = ((openA >> 1) & NOT_KINGS) | (upward(ACES, (oneA << 1) & NOT_ACES) & ~homeA) | upward(ACES, (twoA << 1) & NOT_ACES);
        const goB = ((openB >> 1) & NOT_KINGS) | (upward(ACES, (oneB << 1) & NOT_ACES) & ~homeB) | upward(ACES, (twoB << 1) & NOT_ACES);
        const goes = (c: number) => ((IN_A[c]! & goA) | (IN_B[c]! & goB)) !== 0;
        for (let c = 0; c < COLS; c++) {
          let top = cardAt[c]!;
          if (!goes(top)) continue;
          more = true;
          do {
            if (top < (piles.code[pileAt[c]!]! & 63)) top++;
            else {
              const under = piles.under[pileAt[c]!]!;
              if (under === EMPTY) return false;
              pileAt[c] = under;
              top = known[(under << FACTS_SHIFT) + TOP]!;
            }
            free(top);
            openA |= IN_A[top]!;
            openB |= IN_B[top]!;
          } while (goes(top));
          cardAt[c] = top;
        }
        while (waste !== EMPTY && goes(wasteTop(waste))) {
          more = true;
          waste = wastes.under[waste]!;
          if (waste !== EMPTY) free(wasteTop(waste));
        }
      }
      return true;
    },

    score(p, q) {
      let sum = W.home * (DECK - (p[q + REST]! >> 8)) + W.buried * Math.max(0, depth[p[q + WASTE]!]! - 1);
      const known = facts;
      for (let c = q; c < q + COLS; c++) sum += known[(p[c]! << FACTS_SHIFT) + VALUE]!;
      return sum;
    },

    key(p, q, out, at) {
      columnsKey(p, q, 0, out, at);
      out[at + KEY_WORDS] = p[q + WASTE]! | ((p[q + REST]! & STOCK) << 22);
    },
  };
}
