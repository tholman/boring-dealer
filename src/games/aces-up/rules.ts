// Aces Up: four columns, a stock dealt four cards at a time (one onto each
// column), aces high. A column's top card is discarded when another column's
// top is a higher card of the same suit. Any top card may move to an empty
// column. Won when 48 cards are discarded: only the four aces (which nothing
// outranks, so they never leave) remain.
//
// Layout: tableau (4 columns), stock (1 pile, dealt from the END, as card.toys
// pops it), discard (1 pile). Face-up flags are ignored: the tableau is face
// up and the stock is a fixed, known order.
//
// Sliding a lone card from one empty column to another turns nothing over. All
// it does is choose which card meets which new card, and nobody can choose that
// without seeing the stock. About half of the deals the rules let you win
// need it, so by default it is not played: a deal called won can be
// won by moves that do something. The rest of this is for `proofs`,
// which plays every rule.
//
// Nothing is left out there, but one move is folded into another. Columns are NOT interchangeable: a deal puts the stock's next four cards on
// columns 1..4 in order. What moving a lone card to an empty column changes is
// only which card meets which new card. So a column of one or none (a "free
// slot") is never relocated on its own: when some free slot is empty, a deal
// may first rearrange the free slots' contents any way it likes (every such
// arrangement is reachable by relocations), and the key treats those
// arrangements as one position. A card from a deeper column goes to the
// first empty slot (which empty it takes cannot matter, by the same token,
// except when it is the last: then the free slots stay as they lie, so with
// `proofs` every arrangement of them is tried first).
//
// Search help:
// - The discard follows from the columns and the stock, so it is not in the key.
// - forced(): by default every possible discard is made at once.
//   That is a restriction, not a rule change, so every solution is still
//   legal, but it is not complete: a rare deal is won only by keeping a card
//   out to be the higher card for a lower one after the next deal covers the
//   card that outranks it. With
//   `proofs` only discards that can never matter are forced: the lowest
//   remaining card of a suit, and any discard once the stock is empty (no
//   deal can cover the higher card any more). Sound, but far slower to decide.
// - Lost positions, with `proofs`: isStuck, below. Greedy is over so soon that asking costs more than it saves.
// - No score(): depth-first with discards forced beats best-first here.

import { acesUpBits } from './bits.ts';
import { BitSearch } from '../../search/bit-search.ts';
import { inWasm } from '../../search/wasm.ts';
import { acesUpWasm } from './wasm.ts';
import { NO_CARD, RANK, SUIT, formatCard, type Card } from '../../cards/cards.ts';
import { dealing, empty, pack } from '../../cards/deck.ts';
import { checkGroups, checkPack, readGroup, type Layout } from '../../cards/layout.ts';
import { moveStep, pile, type Step } from '../../cards/step.ts';
import type { Game } from '../../game.ts';
import { Columns } from '../../math/columns.ts';
import { Hasher, addCard, type Hash64 } from '../../math/hash.ts';
import { MoveList } from '../../math/order.ts';

const COLS = 4;
const TOTAL = 48; // discards that win

export type AcesUpGroup = 'tableau' | 'stock' | 'discard';
export type AcesUpLayout = Layout<AcesUpGroup>;

export interface AcesUpState {
  cols: Columns;
  stock: Uint8Array; // bottom first; the next card dealt is stock[stockLen - 1]
  stockLen: number;
  gone: Uint16Array; // per suit, bit (value - 2) set when that card is discarded
  discarded: number; // cards discarded
}

// Move: kind | from << 2 | to << 5 | perm << 8. For a deal or a relocation,
// `perm` says which slot's contents each slot holds before the cards move: 2 bits per slot
// (the source slot), slots 0..3. Undo token: the move, plus the card (<< 16)
// for a discard or the number of cards dealt (<< 16) for a deal.
const DISCARD = 0;
const RELOCATE = 1; // top card of a deeper column to an empty column
const DEAL = 2;
const mv = (kind: number, from: number, to: number, perm = 0) => kind | (from << 2) | (to << 5) | (perm << 8);
const KIND = (m: number) => m & 3;
const FROM = (m: number) => (m >>> 2) & 7;
const TO = (m: number) => (m >>> 5) & 7;
const PERM = (m: number) => (m >>> 8) & 255;
const IDENTITY = 0b11100100; // slot p holds slot p

/** Aces high: 2..14. */
const VALUE = Uint8Array.from({ length: 52 }, (_, c) => (RANK[c] === 1 ? 14 : RANK[c]!));
/** The bit a card sets in `gone`. */
const BIT = Uint16Array.from({ length: 52 }, (_, c) => 1 << (VALUE[c]! - 2));
/** Bits of every lower card of the same suit. */
const BELOW = Uint16Array.from({ length: 52 }, (_, c) => (1 << (VALUE[c]! - 2)) - 1);

export interface AcesUpOptions {
  /**
   * Try every move the rules allow, so an exhausted search is a proof
   * ('unsolvable'). Much slower. By default it plays as a person would:
   * discards whenever it can, and never slides a lone card from one empty
   * column to another just to change what the next deal lands on. Some deals
   * are won only that way, so there it never says more than 'gave-up'.
   */
  proofs?: boolean;
}

/**
 * Can it be told that no column will ever come empty? Until one does no card changes columns, so each stays where
 * it was dealt, and all that's to come is known. Goes deal by deal, and discards all that a card some other column
 * can show could ever beat. A column can show a card once every card on it is gone, and a discarded one still
 * counts, since it could have waited. If that never empties a column, nothing will, and it's lost unless only the
 * four aces are left.
 */
export function isStuck({ cols, stock, stockLen }: AcesUpState): boolean {
  const piles: Card[][] = [];
  const gone: boolean[][] = [];
  const top: number[] = []; // of each column, the highest card that isn't gone: it can show that one, and all above it
  for (let c = 0; c < COLS; c++) {
    if (cols.len[c] === 0) return false;
    piles.push(Array.from({ length: cols.len[c]! }, (_, i) => cols.at(c, i)));
    gone.push(piles[c]!.map(() => false));
    top.push(cols.len[c]! - 1);
  }
  const beaten = (card: Card, c: number): boolean =>
    piles.some((pile, d) => d !== c && pile.some((x, i) => i >= top[d]! && SUIT[x] === SUIT[card] && VALUE[x]! > VALUE[card]!));

  for (let left = stockLen; ; ) {
    for (let more = true; more; ) {
      more = false;
      for (let c = 0; c < COLS; c++) {
        for (; beaten(piles[c]![top[c]!]!, c); more = true) {
          gone[c]![top[c]!] = true;
          top[c] = gone[c]!.lastIndexOf(false);
          if (top[c]! < 0) return false;
        }
      }
    }
    if (left === 0) break;
    for (let c = 0; c < COLS && left > 0; c++) {
      piles[c]!.push(stock[--left]!);
      gone[c]!.push(false);
      top[c] = piles[c]!.length - 1;
    }
  }
  return piles.some((pile, c) => pile.some((card, i) => !gone[c]![i] && RANK[card] !== 1));
}

export function acesUp(options: AcesUpOptions = {}): Game<AcesUpState, AcesUpGroup> {
  const GREEDY = options.proofs !== true;
  const hasher = new Hasher();
  const free: Hash64 = { lo: 0, hi: 0 }; // hash(): the free slots' cards, as a set
  const perms = new Int32Array(24); // scratch: arrange()
  const maxMoves = COLS + COLS + 6 + 24;
  const deals = new MoveList(24); // the deal's rearrangements: 4! at most
  const slots = new Int32Array(COLS); // scratch: positions of the free slots
  const idx = new Int32Array(COLS); // scratch: a permutation of 0..f-1
  const oldLen = new Uint8Array(COLS);
  const oldCard = new Uint8Array(COLS);

  /** Is the top of column c discardable: another top is the same suit and higher. */
  function canDiscard(cols: Columns, c: number, t: Card): boolean {
    const suit = SUIT[t];
    const v = VALUE[t]!;
    for (let d = 0; d < COLS; d++) {
      if (d === c) continue;
      const o = cols.top(d);
      if (o !== NO_CARD && SUIT[o] === suit && VALUE[o]! > v) return true;
    }
    return false;
  }

  /** Writes the free slots (zero or one card) to `slots`; returns how many, and sets empties. */
  let empties = 0;
  function freeSlots(cols: Columns): number {
    let f = 0;
    empties = 0;
    for (let c = 0; c < COLS; c++) {
      if (cols.len[c]! <= 1) {
        slots[f++] = c;
        if (cols.len[c] === 0) empties++;
      }
    }
    return f;
  }

  /** Writes every distinct arrangement of the `f` free slots' contents to `perms`, as it stands first. Returns how many. */
  function arrange(cols: Columns, f: number): number {
    let count = 0;
    for (let i = 0; i < f; i++) idx[i] = i;
    for (;;) {
      // Empties are alike: keep their order.
      let ok = true;
      let lastEmpty = -1;
      let perm = IDENTITY;
      for (let i = 0; i < f; i++) {
        const p = slots[i]!;
        const from = slots[idx[i]!]!;
        perm = (perm & ~(3 << (2 * p))) | (from << (2 * p));
        if (cols.len[from] !== 0) continue;
        if (idx[i]! < lastEmpty) ok = false;
        lastEmpty = idx[i]!;
      }
      if (ok) perms[count++] = perm;
      // The next permutation of idx[0..f).
      let i = f - 2;
      while (i >= 0 && idx[i]! > idx[i + 1]!) i--;
      if (i < 0) return count;
      let j = f - 1;
      while (idx[j]! < idx[i]!) j--;
      let x = idx[i]!;
      idx[i] = idx[j]!;
      idx[j] = x;
      for (let a = i + 1, b = f - 1; a < b; a++, b--) {
        x = idx[a]!;
        idx[a] = idx[b]!;
        idx[b] = x;
      }
    }
  }

  /** Rearranges slot contents: slot p takes the contents slot (perm >> 2p & 3) had. */
  function rearrange(cols: Columns, perm: number): void {
    saveSlots(cols);
    for (let p = 0; p < COLS; p++) {
      const q = (perm >> (2 * p)) & 3;
      if (q !== p) setSlot(cols, p, oldLen[q]!, oldCard[q]!);
    }
  }

  /** Takes a rearrange() back: slot p holds what slot q = src(p) held, so put it back at q. */
  function unarrange(cols: Columns, perm: number): void {
    if (perm === IDENTITY) return;
    saveSlots(cols);
    for (let p = 0; p < COLS; p++) {
      const q = (perm >> (2 * p)) & 3;
      if (q !== p) setSlot(cols, q, oldLen[p]!, oldCard[p]!);
    }
  }

  /** Notes each column's length and bottom card (a free slot's one card). */
  function saveSlots(cols: Columns): void {
    for (let c = 0; c < COLS; c++) {
      oldLen[c] = cols.len[c]!;
      oldCard[c] = cols.at(c, 0);
    }
  }

  /** Makes column c a free slot holding `len` (0 or 1) cards, `card` if one. */
  function setSlot(cols: Columns, c: number, len: number, card: Card): void {
    cols.len[c] = 0;
    if (len) cols.push(c, card);
  }

  const game: Game<AcesUpState, AcesUpGroup> = {
    id: GREEDY ? 'aces-up' : 'aces-up-complete',
    complete: !GREEDY,
    groups: ['tableau', 'stock', 'discard'],
    stock: { to: 'tableau', count: COLS, spread: true },
    maxMoves,
    maxStates: 10_000,
    grading: { by: 'search', cuts: [144, 622] },
    search: inWasm(acesUpWasm(GREEDY), BitSearch),
    bits: acesUpBits(GREEDY),

    /** One face-up card per column; 48 to the stock. */
    ...dealing(pack(), (d) => {
      const tableau = Array.from({ length: COLS }, () => [d.next(true)]);
      return { tableau, stock: [d.rest(false)], discard: empty(1) };
    }),

    load(layout: AcesUpLayout): AcesUpState {
      checkGroups(layout, game.groups);
      const tableau = readGroup(layout, 'tableau', COLS);
      const stock = readGroup(layout, 'stock', 1)[0]!;
      const discard = readGroup(layout, 'discard', 1)[0]!;
      checkPack([...tableau, stock, discard], 1);
      const s: AcesUpState = {
        cols: new Columns(COLS),
        stock: new Uint8Array(52),
        stockLen: stock.cards.length,
        gone: new Uint16Array(4),
        discarded: 0,
      };
      s.cols.load(tableau, false);
      s.stock.set(stock.cards);
      for (const c of discard.cards) {
        if (RANK[c] === 1) throw new Error('boring-dealer: an ace cannot be in the discard');
        s.gone[SUIT[c]!]! |= BIT[c]!;
        s.discarded++;
      }
      return s;
    },

    moves({ cols, stockLen }, out, at) {
      let n = 0;
      for (let c = 0; c < COLS; c++) {
        const t = cols.top(c);
        if (t !== NO_CARD && canDiscard(cols, c, t)) out[at + n++] = mv(DISCARD, c, 0);
      }
      const f = freeSlots(cols);
      if (empties > 0) {
        const e = cols.firstEmpty();
        // Greedy, lone cards stay put, so which empty column it takes matters while there is a deal to come.
        const last = GREEDY && stockLen > 0 ? COLS - 1 : e;
        for (let c = 0; c < COLS; c++) {
          if (cols.len[c]! < 2) continue;
          for (let to = e; to <= last; to++) if (cols.len[to] === 0) out[at + n++] = mv(RELOCATE, c, to, IDENTITY);
        }
        // Filling the last empty column freezes the free slots as they lie, so
        // any other arrangement has to be made first.
        if (!GREEDY && empties === 1 && f > 1) {
          const count = arrange(cols, f);
          for (let c = 0; c < COLS; c++) {
            if (cols.len[c]! < 2) continue;
            for (let i = 1; i < count; i++) {
              let to = 0;
              while (((perms[i]! >> (2 * to)) & 3) !== e) to++;
              out[at + n++] = mv(RELOCATE, c, to, perms[i]!);
            }
          }
        }
      }
      if (stockLen > 0) {
        const k = stockLen < COLS ? stockLen : COLS;
        // Every distinct rearrangement of the free slots' contents (only when
        // one is empty), then the deal. Empties are alike: keep their order.
        if (GREEDY || empties === 0 || f === 1) {
          deals.add(mv(DEAL, 0, 0, IDENTITY), 0);
        } else {
          const count = arrange(cols, f);
          for (let i = 0; i < count; i++) {
            const perm = perms[i]!;
            let landOnEmpty = 0;
            for (let j = 0; j < f; j++) {
              const p = slots[j]!;
              if (p < k && cols.len[(perm >> (2 * p)) & 3] === 0) landOnEmpty++;
            }
            deals.add(mv(DEAL, 0, 0, perm), 8 - landOnEmpty);
          }
        }
        n += deals.writeTo(out, at + n);
      }
      return n;
    },

    play(s, m) {
      const { cols } = s;
      const from = FROM(m);
      switch (KIND(m)) {
        case DISCARD: {
          const card = cols.pop(from);
          s.gone[SUIT[card]!]! |= BIT[card]!;
          s.discarded++;
          return m | (card << 16);
        }
        case RELOCATE:
          if (PERM(m) !== IDENTITY) rearrange(cols, PERM(m));
          cols.push(TO(m), cols.pop(from));
          return m;
        default: {
          if (PERM(m) !== IDENTITY) rearrange(cols, PERM(m));
          const k = s.stockLen < COLS ? s.stockLen : COLS;
          for (let c = 0; c < k; c++) cols.push(c, s.stock[--s.stockLen]!);
          return m | (k << 16);
        }
      }
    },

    undo(s, m) {
      const { cols } = s;
      const from = FROM(m);
      switch (KIND(m)) {
        case DISCARD: {
          const card = (m >>> 16) & 63;
          cols.push(from, card);
          s.gone[SUIT[card]!]! &= ~BIT[card]!;
          s.discarded--;
          break;
        }
        case RELOCATE:
          cols.push(from, cols.pop(TO(m)));
          unarrange(cols, PERM(m));
          break;
        default: {
          const k = (m >>> 16) & 7;
          for (let c = k - 1; c >= 0; c--) s.stock[s.stockLen++] = cols.pop(c);
          unarrange(cols, PERM(m));
        }
      }
    },

    forced({ cols, gone, stockLen }) {
      for (let c = 0; c < COLS; c++) {
        const t = cols.top(c);
        if (t === NO_CARD) continue;
        if ((GREEDY || stockLen === 0 || (gone[SUIT[t]!]! & BELOW[t]!) === BELOW[t]) && canDiscard(cols, c, t)) return mv(DISCARD, c, 0);
      }
      return -1;
    },

    won: (s) => s.discarded === TOTAL,
    ...(GREEDY ? { whole: () => acesUp({ proofs: true }) } : { dead: isStuck }),

    hash({ cols, stockLen }, out) {
      // Columns by place (a deal feeds them in order). With `proofs`, the free slots
      // as a set when one of them is empty, since the deal may rearrange them.
      const f = freeSlots(cols);
      hasher.begin(stockLen);
      free.lo = 0;
      free.hi = 0;
      for (let c = 0; c < COLS; c++) {
        const n = cols.len[c]!;
        if (GREEDY || n >= 2 || empties === 0) {
          cols.addCards(hasher, c).add(0xff);
        } else {
          hasher.add(0xfe);
          if (n === 1) addCard(free, cols.at(c, 0));
        }
      }
      hasher.add(free.lo).add(free.hi).add(f).end(out);
    },

    steps({ cols }, m, out: Step[]) {
      switch (KIND(m)) {
        case DISCARD:
          out.push({ type: 'remove', piles: [pile('tableau', FROM(m))] });
          break;
        case RELOCATE:
          if (PERM(m) !== IDENTITY) rearrangeSteps(cols, PERM(m), out);
          out.push(moveStep(pile('tableau', FROM(m)), pile('tableau', TO(m))));
          break;
        default: {
          // Rearrangement as lone-card relocations through the empty slot, then the deal.
          const perm = PERM(m);
          if (perm !== IDENTITY) rearrangeSteps(cols, perm, out);
          out.push({ type: 'deal' });
        }
      }
    },

    dump({ cols, stock, stockLen, discarded }) {
      const cards = Array.from(stock.subarray(0, stockLen), (x) => formatCard(x));
      return `${cols.dump()}\nstock: ${cards.join(' ')}\ndiscarded: ${discarded}`;
    },
  };

  /**
   * Public relocations that turn the current free slots into `perm`'s
   * arrangement, moving lone cards through empty slots. Simulated on a copy of
   * the slots' contents; the real state is untouched. Only for steps().
   */
  function rearrangeSteps(cols: Columns, perm: number, out: Step[]): void {
    const FIXED = 254;
    const cur = new Uint8Array(COLS);
    const goal = new Uint8Array(COLS);
    for (let p = 0; p < COLS; p++) cur[p] = cols.len[p]! >= 2 ? FIXED : cols.len[p] === 1 ? cols.at(p, 0) : NO_CARD;
    for (let p = 0; p < COLS; p++) goal[p] = cur[p] === FIXED ? FIXED : cur[(perm >> (2 * p)) & 3]!;
    const move = (a: number, b: number) => {
      out.push(moveStep(pile('tableau', a), pile('tableau', b)));
      cur[b] = cur[a]!;
      cur[a] = NO_CARD;
    };
    for (let guard = 0; guard < 32; guard++) {
      let todo = false;
      for (let p = 0; p < COLS; p++) {
        if (cur[p] === goal[p]) continue;
        todo = true;
        if (cur[p] !== NO_CARD) continue;
        // An empty slot that wants a card: bring it.
        for (let q = 0; q < COLS; q++) if (cur[q] === goal[p]) { move(q, p); break; }
        break;
      }
      if (!todo) return;
      let progressed = false;
      for (let p = 0; p < COLS; p++) {
        if (cur[p] === NO_CARD && goal[p] !== NO_CARD) progressed = true;
      }
      if (progressed) continue;
      // Every empty slot should stay empty: park a misplaced card in one.
      let blank = 0;
      while (cur[blank] !== NO_CARD) blank++;
      for (let q = 0; q < COLS; q++) {
        if (cur[q] !== goal[q] && cur[q] !== NO_CARD && cur[q] !== FIXED) {
          move(q, blank);
          break;
        }
      }
    }
  }
  return game;
}
