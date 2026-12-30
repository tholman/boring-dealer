// Spider: two decks (104 cards) in 1, 2 or 4 suits, ten tableau columns.
// Build down in any suit; only a same-suit descending run moves, from any
// card of the run to the top (a part of a run is fine). An empty column
// takes any run. A stock deal puts one card face up on each column, from the
// top of the stock (the last card of the pile), and needs every column
// non-empty. A K..A run of one suit leaves the column for a foundation the
// moment it is complete, after every move and every deal; a face-down card
// that becomes the top turns face up. Won when all eight runs are home.
//
// Layout: tableau (10 piles, bottom first, face-down cards first: `~7H`),
// stock (1 pile, bottom first, so the last card deals first), foundation
// (8 piles, each a complete K..A run, or fewer piles of them: empty piles
// are fine). 1 and 2 suit packs use the first suits of SUITS (spades, then
// hearts), as card.toys builds them.
//
// Left out by default (a subset of the rules, so every solution replays, but an
// exhausted search is no proof: the game declares `complete: false`, and says lost only when isStuck does): a run
// goes to an empty column whole, never in part (in 1 suit, in part too), and
// only to the first empty column; a part of a run moves only onto a card of
// its own suit; a run that is the whole of its column never moves to an empty
// one (it only swaps columns); and columns that trade places are one position.
// Nor does it fiddle: a run is only split when the card that uncovers could go
// onto the top of a column, and a run on an 8 goes to another 8, not of its own
// suit, only when what it leaves could go somewhere.
//
// With `proofs` every position the rules can reach is searched. A deal drops
// its cards on the columns in order, so while there is one to come, places
// matter: the key keeps the columns in order, and a run that is a whole column
// may move to every empty one. Two things are still skipped:
// - A run that leaves cards behind goes only to the first empty column. To
//   reach another one it moves on from there, as a whole column.
// - With no deal to come, places mean nothing: any line works the same with
//   the columns in another order. So the key forgets the order, all empty
//   columns are the first one, and a whole column never moves to one.
//
// A stock of fewer than ten cards is never dealt. No real game has one.
//
// Lost positions, with nothing left to deal: isStuck, below.
//
// Graduation is the rule's own effect inside play(): the token (and, for a
// deal that graduates several runs, a short history) lets undo put the run
// and any flipped card back.

import { spiderBits } from './bits.ts';
import { BitSearch } from '../../search/bit-search.ts';
import { inWasm } from '../../search/wasm.ts';
import { spiderWasm } from './wasm.ts';
import { NO_CARD, RANK, SUIT } from '../../cards/cards.ts';
import { dealing, empty, pack } from '../../cards/deck.ts';
import { checkGroups, readGroup, type Layout } from '../../cards/layout.ts';
import { moveStep, pile } from '../../cards/step.ts';
import type { Game, Weights } from '../../game.ts';
import { fitsSuit } from '../../math/build.ts';
import { Columns } from '../../math/columns.ts';
import { fmix, Hasher, type Hash64 } from '../../math/hash.ts';
import { MoveList } from '../../math/order.ts';

export interface SpiderOptions {
  /** Suits in the two decks: 1, 2 or 4. Default 4. */
  suits?: 1 | 2 | 4;
  /**
   * Try every move that can matter, so an exhausted search is a proof
   * ('unsolvable'). Much slower to win, and a whole deal is nearly always too
   * big to prove lost: it is for positions further on. By default some moves
   * that hardly ever help are skipped, and it never says more than 'gave-up'.
   */
  proofs?: boolean;
}

const COLS = 10;
const RUNS = 8;
const STOCK_MAX = 104;

export type SpiderGroup = 'tableau' | 'stock' | 'foundation';
export type SpiderLayout = Layout<SpiderGroup>;

export interface SpiderState {
  cols: Columns; // the top card of a column is always face up
  stock: Uint8Array; // bottom first; the next deal takes the last ten
  stockLen: number;
  home: number; // runs graduated
  history: Int32Array; // graduations since load(), in order
  historyLen: number;
  vacant: number[]; // the foundation pile each run takes, by how many are home already
}

// Move: from | to << 4 | count << 8, or DEAL. Undo token for a move:
// move << 1, bit 13 the source flipped a card, then graduated runs << 14. For a
// deal: 1 | graduated runs << 1. Each run is on the history, as
// column | suit << 4 | flipped << 6.
const DEAL = 1 << 12;
const mv = (from: number, to: number, count: number) => from | (to << 4) | (count << 8);
const FROM = (m: number) => m & 15;
const TO = (m: number) => (m >>> 4) & 15;
const COUNT = (m: number) => (m >>> 8) & 15;

/** What a position costs: the sum of these. Lower is nearer to a win. */
export interface SpiderScore {
  /** A run not yet home. */
  run: number;
  /** A row still in the stock. */
  stock: number;
  /** A face-down card: a column's first (the lowest), second, and so on. */
  down: readonly [number, number, number, number, number];
  /** Two neighbours a rank apart, but not of one suit. */
  desc: number;
  /** A card on a lower one. */
  over: number;
  /** A card more than a rank below the one it is on, or level with it. */
  drop: number;
  /** Two neighbours that go together: this much off. */
  same: number;
  /** An empty column: off. */
  empty: number;
  /** With proofs, the other way: an empty column in the way of a deal. */
  fill: number;
  /** A King at the foot of a column: off. */
  king: number;
  /** A run of ten or more: off. */
  long: number;
  /** A face-down card under the face-up ones. */
  hides: number;
}

// Found by a machine: it changed a few weights at a time, played 700 to 4,000 deals
// with them, and kept what took the least searching per win.
const SCORES: Record<1 | 2 | 4, SpiderScore> = {
  1: { run: 948, stock: 277, down: [203, 117, 424, 165, 62], desc: 33, over: 36, drop: 26, same: 3, empty: -3, fill: 11, king: 0, long: 168, hides: 0 },
  2: { run: 305, stock: 277, down: [82, 123, 60, 60, 60], desc: 45, over: 36, drop: 36, same: 5, empty: 22, fill: 28, king: 12, long: 146, hides: -12 },
  4: { run: 3, stock: 168, down: [83, 44, 60, 32, 38], desc: 39, over: 33, drop: 30, same: -1, empty: 20, fill: 12, king: 7, long: 53, hides: -38 },
};
// With proofs there are more moves to look through, and these do better.
const PROOF_SCORES: Record<1 | 2 | 4, SpiderScore> = {
  1: { run: 600, stock: 277, down: [148, 92, 174, 168, 42], desc: 33, over: 36, drop: 31, same: 3, empty: -3, fill: 12, king: 0, long: 168, hides: 4 },
  2: { run: 243, stock: 277, down: [57, 102, 60, 60, 60], desc: 45, over: 36, drop: 36, same: 5, empty: 17, fill: 24, king: 12, long: 71, hides: -12 },
  4: { run: 4, stock: 168, down: [83, 44, 60, 32, 49], desc: 39, over: 24, drop: 24, same: 0, empty: 20, fill: 12, king: 7, long: 53, hides: -26 },
};
const WEIGHTS: Record<1 | 2 | 4, Weights> = {
  1: { score: 1, depth: 0, beam: 1, tries: 9, shake: 38, worn: 82, back: 50 },
  2: { score: 1, depth: 21, patience: 4_276, tries: 5, shake: 60 },
  4: { score: 1, depth: 0, beam: 14, tries: 6, shake: 100, worn: 47 },
};

// Move ordering priorities, lower first (best-first uses them only to break ties).
const P_SAME = 10; // join onto the same suit
const P_DIFF = 20; // join onto another suit
const P_EMPTY = 50; // a run to an empty column
const P_REVEAL = 8; // bonus: moves every face-up card of a column
const P_DOWN = 2; // bonus on top of that: and a face-down card turns up
const P_SPLIT = 8; // penalty: leaves part of a run behind
const P_DEAL = 80;
const P_SHIFT = 80; // a whole column to an empty one

/**
 * With no deal to come, can it be told that no column will ever empty? Then it's lost: a win empties them all.
 * Every run that some card in reach could hold moves off, and stays out of the way for good, which shows what
 * lies under it. When nothing more moves and no column is empty, only a whole suit going home could help, so it
 * isn't called lost if every rank of a suit has come into reach.
 */
export function isStuck({ cols, stockLen }: SpiderState): boolean {
  if (stockLen >= COLS) return false;
  const left = Uint8Array.from(cols.len); // of each column, the cards not moved off yet
  const open = new Uint8Array(15); // ranks a run could go onto
  const inReach = new Uint8Array(52);
  const runs = new Uint8Array(COLS); // the length of the run each column ends in now

  /** Notes the run that column c ends in. */
  const show = (c: number): void => {
    const top = left[c]! - 1;
    let n = 1;
    while (top - n >= cols.down[c]! && fitsSuit(cols.at(c, top - n + 1), cols.at(c, top - n))) n++;
    runs[c] = n;
    open[RANK[cols.at(c, top)]!] = 1;
    for (let i = 0; i < n; i++) inReach[cols.at(c, top - i)] = 1;
  };

  for (let c = 0; c < COLS; c++) {
    if (left[c] === 0) return false;
    show(c);
  }
  for (let moved = true; moved; ) {
    moved = false;
    for (let c = 0; c < COLS; c++) {
      while (open[RANK[cols.at(c, left[c]! - runs[c]!)]! + 1]) {
        left[c]! -= runs[c]!;
        if (left[c] === 0) return false;
        show(c);
        moved = true;
      }
    }
  }
  for (let suit = 0; suit < 4; suit++) if (inReach.subarray(suit * 13, suit * 13 + 13).every((x) => x === 1)) return false;
  return true;
}

export function spider(options: SpiderOptions = {}): Game<SpiderState, SpiderGroup> {
  const SUITS_N = options.suits ?? 4;
  if (SUITS_N !== 1 && SUITS_N !== 2 && SUITS_N !== 4) throw new Error('boring-dealer: spider suits must be 1, 2 or 4');
  const COPIES = 8 / SUITS_N;
  const PROOFS = options.proofs === true;
  const W = (PROOFS ? PROOF_SCORES : SCORES)[SUITS_N];
  // A beam can't prove much: it would have to grow until nothing is left out.
  const weights: Weights = PROOFS ? { score: 1, depth: 16 } : WEIGHTS[SUITS_N];

  const acc: Hash64 = { lo: 0, hi: 1 };
  const hasher = new Hasher();
  // Per source: up to 9 destinations, or up to 13 counts to an empty column; or a whole column to each empty one.
  const maxMoves = COLS * 22 + 1;
  const list = new MoveList(maxMoves);
  const runOf = new Uint8Array(COLS);
  const shown = new Uint8Array(16); // moves(): 1 for each rank on top of a column

  /** moves(): without its top `n` cards, could column a's next run go onto the top of a column, or part of it? */
  function leaves({ cols }: SpiderState, a: number, n: number): boolean {
    for (let i = cols.len[a]! - n - 1; ; i--) {
      if (shown[RANK[cols.at(a, i)]! + 1]) return true;
      if (i <= cols.down[a]! || !fitsSuit(cols.at(a, i), cols.at(a, i - 1))) return false;
    }
  }

  /** Graduates the complete run on top of column c; returns 1 if that turned a card over, else 0. */
  function graduate(s: SpiderState, c: number): number {
    s.cols.liftRun(c);
    s.home++;
    return s.cols.reveal(c);
  }

  /** Sends home the run that column c just completed, noting it. Returns how many went. */
  function settle(s: SpiderState, c: number): number {
    let n = 0;
    // Under a run there is never another whole one, but in a hand-made layout there may be.
    for (let suit = s.cols.fullRun(c); suit >= 0; suit = PROOFS ? s.cols.fullRun(c) : -1) {
      s.history[s.historyLen++] = c | (suit << 4) | (graduate(s, c) << 6);
      n++;
    }
    return n;
  }

  /** Takes back the last n runs that settle() sent home. */
  function unsettle(s: SpiderState, n: number): void {
    for (; n > 0; n--) {
      const h = s.history[--s.historyLen]!;
      putBack(s, h & 15, (h >>> 4) & 3, (h >>> 6) & 1);
    }
  }

  function putBack(s: SpiderState, c: number, suit: number, flipped: number): void {
    if (flipped) s.cols.hide(c);
    s.cols.dropRun(c, suit);
    s.home--;
  }

  function evaluate(s: SpiderState): number {
    const { cols } = s;
    const toCome = PROOFS && s.stockLen >= COLS;
    let sum = W.run * (RUNS - s.home) + W.stock * ((s.stockLen / COLS) | 0);
    for (let c = 0; c < COLS; c++) {
      const n = cols.len[c]!;
      const down = cols.down[c]!;
      if (n === 0) sum += toCome ? W.fill : -W.empty;
      else if (down > 0) sum += W.hides;
      else if (RANK[cols.at(c, 0)] === 13) sum -= W.king;
      for (let i = 0; i < down; i++) sum += W.down[Math.min(i, 4)]!;
      for (let i = down + 1, run = 1; i < n; i++) {
        const card = cols.at(c, i);
        const on = cols.at(c, i - 1);
        if (fitsSuit(card, on)) {
          sum -= W.same;
          if (++run === 10) sum -= W.long;
          continue;
        }
        run = 1;
        sum += RANK[card]! + 1 === RANK[on] ? W.desc : RANK[card]! > RANK[on]! ? W.over : W.drop;
      }
    }
    return sum;
  }

  const game: Game<SpiderState, SpiderGroup> = {
    id: `spider-${SUITS_N}${PROOFS ? '-complete' : ''}`,
    groups: ['tableau', 'stock', 'foundation'],
    stock: { to: 'tableau', count: COLS, spread: true },
    maxMoves,
    maxStates: PROOFS ? 100_000 : { 1: 40_000, 2: 24_000, 4: 250_000 }[SUITS_N],
    grading: SUITS_N === 1 ? { by: 'player', cuts: [0.825, 0.975] } : { by: 'search', cuts: SUITS_N === 2 ? [1_480, 2_220] : [21_900, 36_000] },
    complete: PROOFS,
    search: inWasm(spiderWasm(SUITS_N, PROOFS, W, weights), BitSearch),
    bits: spiderBits(SUITS_N, PROOFS, maxMoves, {
      deal: DEAL,
      score: W,
      order: { same: P_SAME, diff: P_DIFF, empty: P_EMPTY, reveal: P_REVEAL, down: P_DOWN, split: P_SPLIT, deal: P_DEAL, shift: P_SHIFT },
    }),

    /**
     * 104 cards: the suits in play (of spades, hearts, clubs, diamonds, card.toys'
     * order) repeated; columns of 6, 6, 6, 6 then six of 5, the top face up; 50 to the stock.
     */
    ...dealing(pack(COPIES, [0, 1, 3, 2].slice(0, SUITS_N)), (d) => {
      const tableau = Array.from({ length: COLS }, (_, i) => [...d.take(i < 4 ? 5 : 4, false), d.next(true)]);
      return { tableau, stock: [d.rest(false)], foundation: empty(8) };
    }),

    load(layout: SpiderLayout): SpiderState {
      checkGroups(layout, game.groups);
      const tableau = readGroup(layout, 'tableau', COLS);
      const stock = readGroup(layout, 'stock', 1)[0]!;
      const foundation = readGroup(layout, 'foundation', layout.foundation?.length ?? 0);
      const s: SpiderState = {
        cols: new Columns(COLS),
        stock: new Uint8Array(STOCK_MAX),
        stockLen: stock.cards.length,
        home: 0,
        history: new Int32Array(RUNS + 2),
        historyLen: 0,
        vacant: [],
      };
      const { cols } = s;
      const counts = new Uint8Array(52);
      cols.load(tableau, true);
      for (let c = 0; c < COLS; c++) cols.reveal(c); // the top card of a column is always up
      for (const p of tableau) for (const x of p.cards) counts[x]!++;
      s.stock.set(stock.cards);
      for (const x of stock.cards) counts[x]!++;
      for (const [i, p] of foundation.entries()) {
        if (p.cards.length === 0) continue;
        s.vacant.push(i);
        const a = p.cards[p.cards.length - 1]!;
        if (p.cards.length !== 13 || RANK[a] !== 1 || p.cards.some((x, i) => x !== a + 12 - i)) {
          throw new Error('boring-dealer: a spider foundation holds one K..A run');
        }
        s.home++;
        for (const x of p.cards) counts[x]!++;
      }
      for (let i = 0; i < RUNS; i++) if (!s.vacant.includes(i)) s.vacant.push(i);
      for (let x = 0; x < 52; x++) {
        const want = SUIT[x]! < SUITS_N ? COPIES : 0;
        if (counts[x] !== want) throw new Error(`boring-dealer: the layout holds ${counts[x]} of card ${x}, expected ${want}`);
      }
      // Runs already complete leave at the first move; take them now.
      for (let c = 0; c < COLS; c++) while (cols.fullRun(c) >= 0) graduate(s, c);
      return s;
    },

    moves(s, out, at) {
      const { cols } = s;
      shown.fill(0);
      for (let c = 0; c < COLS; c++) {
        runOf[c] = cols.suitRun(c);
        if (runOf[c]! > 0) shown[RANK[cols.top(c)]!] = 1;
      }
      const emptyCols = cols.empties();
      const firstEmpty = cols.firstEmpty();
      for (let a = 0; a < COLS; a++) {
        const run = runOf[a]!;
        if (run === 0) continue;
        const na = cols.len[a]!;
        const faceUp = na - cols.down[a]!;
        const r0 = RANK[cols.top(a)]!;
        for (let b = 0; b < COLS; b++) {
          if (b === a) continue;
          const d = cols.top(b);
          if (d === NO_CARD) continue;
          const k = RANK[d]! - 1 - r0;
          if (k < 0 || k >= run) continue;
          const count = k + 1;
          const lead = cols.at(a, na - 1 - k);
          // A part of a run goes only onto its own suit, unless this is a proof.
          if (!PROOFS && count < run && SUIT[lead] !== SUIT[d]) continue;
          if (!PROOFS && count < run && !shown[RANK[d]! + 1]) continue; // what it uncovers is a card like d
          if (!PROOFS && count === run && count < faceUp && SUIT[lead] !== SUIT[d] && RANK[cols.at(a, na - 1 - run)] === RANK[d] && !leaves(s, a, run)) continue;
          let p = SUIT[lead] === SUIT[d] ? P_SAME : P_DIFF;
          if (count === faceUp) p -= P_REVEAL + (cols.down[a]! > 0 ? P_DOWN : 0);
          if (count < run) p += P_SPLIT;
          list.add(mv(a, b, count), p);
        }
        // To the first empty column: the whole run, and any part of it for a proof or in 1 suit. A column that is only that run would just swap.
        if (firstEmpty >= 0) {
          for (let k = run; k >= (PROOFS || SUITS_N === 1 ? 1 : run); k--) {
            if (k === na) {
              // And with a deal to come, where it stands matters.
              if (PROOFS && s.stockLen >= COLS) for (let e = firstEmpty; e < COLS; e++) if (cols.len[e] === 0) list.add(mv(a, e, k), P_SHIFT);
              continue;
            }
            if (!PROOFS && k < run && !shown[r0 + k + 1]) continue;
            list.add(mv(a, firstEmpty, k), P_EMPTY + (k < run ? P_SPLIT : 0) - (k === faceUp ? P_REVEAL : 0));
          }
        }
      }
      if (emptyCols === 0 && s.stockLen >= COLS) list.add(DEAL, P_DEAL);
      return list.writeTo(out, at);
    },

    play(s, m) {
      const { cols } = s;
      if (m === DEAL) {
        const base = s.stockLen - 1;
        for (let c = 0; c < COLS; c++) cols.push(c, s.stock[base - c]!);
        s.stockLen -= COLS;
        let graduated = 0;
        for (let c = 0; c < COLS; c++) graduated += settle(s, c);
        return 1 | (graduated << 1);
      }
      const from = FROM(m);
      const to = TO(m);
      cols.move(from, to, COUNT(m));
      const token = (m << 1) | (cols.reveal(from) << 13);
      return token | (((PROOFS ? settle(s, from) : 0) + settle(s, to)) << 14);
    },

    undo(s, token) {
      const { cols } = s;
      if (token & 1) {
        unsettle(s, token >>> 1);
        for (let c = 0; c < COLS; c++) cols.pop(c);
        s.stockLen += COLS;
        return;
      }
      const m = (token >>> 1) & 0xfff;
      const from = FROM(m);
      unsettle(s, token >>> 14);
      if (token & (1 << 13)) cols.hide(from);
      cols.move(TO(m), from, COUNT(m));
    },

    won: (s) => s.home === RUNS,
    dead: isStuck,

    score: evaluate,
    weights,

    hash(s, out) {
      if (PROOFS && s.stockLen >= COLS) {
        // A deal to come: every column in its place.
        hasher.begin(s.stockLen);
        for (let c = 0; c < COLS; c++) s.cols.addCards(hasher.add(s.cols.down[c]!), c).add(0xff);
        hasher.end(out);
        return;
      }
      // Columns are interchangeable; the stock's contents are fixed, so only
      // how much is left matters; graduated runs follow from the rest.
      acc.lo = 0;
      acc.hi = 0;
      s.cols.addKeys(acc);
      const x = s.stockLen * 0x9e3779b1;
      out.lo = fmix(acc.lo ^ x);
      out.hi = fmix(acc.hi ^ acc.lo ^ (x >>> 3)) | 1;
    },

    steps(s, m, out) {
      if (m === DEAL) out.push({ type: 'deal' });
      else out.push(moveStep(pile('tableau', FROM(m)), pile('tableau', TO(m)), COUNT(m)));
      // Plays it and takes it back, to learn which runs it sends home.
      const { home, historyLen } = s;
      const token = game.play(s, m);
      for (let i = 0; home + i < s.home; i++) {
        out.push(moveStep(pile('tableau', s.history[historyLen + i]! & 15), pile('foundation', s.vacant[home + i]!), 13));
      }
      game.undo(s, token);
    },

    dump(s) {
      return `${s.cols.dump()}\nstock: ${s.stockLen}\nhome: ${s.home}`;
    },
  };
  return game;
}
