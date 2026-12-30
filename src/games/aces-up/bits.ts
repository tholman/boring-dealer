// Aces Up packed. A column's cards always lie in the order they were dealt: a
// deal puts later cards on top, and a card only ever moves to an empty column.
// So number the cards by when they are dealt and a column is just a set, 52
// bits in two integers, its top the highest bit. Discarding clears a bit,
// moving a lone card swaps two sets, and dealing sets a bit in each.
//
// Words: columns 1..4, cards 0..27 | columns 1..4, cards 28..51 | stock left.
//
// The key says for each card whether it is on the table and in which column:
// three bits a card, and the deals left, 160 bits. Greedy, lone cards stay put
// and that is all. Otherwise, when a column is empty the columns of one or none
// may trade places at the next deal, so the key sorts them first, as the Game
// treats every such arrangement as one position.
//
// The moves of a deal depend only on which columns are empty, hold one card
// or are deeper, and on how many cards it deals: every list is made once.

import type { AcesUpState } from './rules.ts';
import { MoveList } from '../../math/order.ts';
import type { BitGame } from '../../bit-game.ts';
import { highBit } from '../../bits/words.ts';

const COLS = 4;
const LOW = 28; // cards in the first word of a column
const HIGH = 4; // offset of the second
const STOCK = 8;
const NONE = 52; // no card, as a place in the order

const DISCARD = 0;
const RELOCATE = 1;
const DEAL = 2;
const IDENTITY = 0b11100100;
const deal = (perm: number) => DEAL | (perm << 8);

/** Every distinct way to rearrange the columns of one or none before a deal of k cards, best first (as games/aces-up.ts, moves). */
function dealsFor(depth: readonly number[], k: number, list: MoveList): number[] {
  const slots = [0, 1, 2, 3].filter((c) => depth[c]! < 2);
  if (slots.length < 2 || !slots.some((c) => depth[c] === 0)) return [deal(IDENTITY)];
  const place = (at: number, perm: number, used: number, lastEmpty: number, onEmpty: number): void => {
    if (at === slots.length) return list.add(deal(perm), 8 - onEmpty);
    const p = slots[at]!;
    for (const c of slots) {
      if (used & (1 << c)) continue;
      const bare = depth[c] === 0;
      if (bare && c < lastEmpty) continue; // empties are alike: keep their order
      place(at + 1, (perm & ~(3 << (2 * p))) | (c << (2 * p)), used | (1 << c), bare ? c : lastEmpty, onEmpty + (bare && p < k ? 1 : 0));
    }
  };
  place(0, IDENTITY, 0, -1, 0);
  const out = new Int32Array(24);
  return Array.from(out.subarray(0, list.writeTo(out, 0)));
}

/** The deals' moves by k << 8 | two bits a column (0, 1 or 2 for more): a slice of `all` from[i] .. from[i + 1]. */
function dealTable(): { all: Int32Array; from: Int32Array } {
  const all: number[] = [];
  const from = new Int32Array((5 << 8) + 1);
  const list = new MoveList(24);
  for (let i = 0; i < 5 << 8; i++) {
    from[i] = all.length;
    const depth = [i & 3, (i >> 2) & 3, (i >> 4) & 3, (i >> 6) & 3];
    if (i >> 8 && !depth.includes(3)) all.push(...dealsFor(depth, i >> 8, list));
  }
  from[5 << 8] = all.length;
  return { all: Int32Array.from(all), from };
}

/** By two bits a column, where the last empty column is about to be filled: every other arrangement first, and where the empty then is, as to << 5 | perm << 8. */
function relocationTable(): Int32Array[] {
  return Array.from({ length: 256 }, (_, i) => {
    const depth = [i & 3, (i >> 2) & 3, (i >> 4) & 3, (i >> 6) & 3];
    const slots = [0, 1, 2, 3].filter((c) => depth[c]! < 2);
    const empty = depth.indexOf(0);
    if (depth.includes(3) || empty < 0 || depth.lastIndexOf(0) !== empty) return new Int32Array(0);
    const out: number[] = [];
    const place = (at: number, perm: number, used: number, to: number): void => {
      if (at === slots.length) return void out.push((to << 5) | (perm << 8));
      const p = slots[at]!;
      for (const c of slots) if (!(used & (1 << c))) place(at + 1, (perm & ~(3 << (2 * p))) | (c << (2 * p)), used | (1 << c), c === empty ? p : to);
    };
    place(0, IDENTITY, 0, 0);
    return Int32Array.from(out.slice(1)); // the first is as it stands
  });
}

export function acesUpBits(greedy: boolean): BitGame<AcesUpState> {
  const { all, from } = dealTable();
  const relocations = greedy ? undefined : relocationTable();
  // Fixed for a deal. By place in the order dealt: the lower and the higher
  // cards of the card's suit, as sets in two words. NONE has neither.
  const lowerLow = new Int32Array(NONE + 1);
  const lowerHigh = new Int32Array(NONE + 1);
  const higherLow = new Int32Array(NONE + 1);
  const higherHigh = new Int32Array(NONE + 1);
  let cards = 0; // in play at the start
  let acesLow = 0;
  let acesHigh = 0;
  // Scratch.
  const tops = new Uint8Array(COLS);
  let topsLow = 0;
  let topsHigh = 0;
  const low = new Int32Array(COLS);
  const high = new Int32Array(COLS);
  const keptLow = new Int32Array(COLS); // stuck()
  const keptHigh = new Int32Array(COLS);
  const showLow = new Int32Array(COLS);
  const showHigh = new Int32Array(COLS);
  const leftTop = new Int32Array(COLS);

  function topOf(p: Int32Array, at: number): number {
    const h = p[at + HIGH]!;
    if (h !== 0) return LOW + highBit(h);
    const l = p[at]!;
    return l !== 0 ? highBit(l) : NONE;
  }

  /** The columns' top cards, into `tops`, and all as one set. */
  function readTops(p: Int32Array, q: number): void {
    topsLow = topsHigh = 0;
    for (let c = 0; c < COLS; c++) {
      const t = topOf(p, q + c);
      tops[c] = t;
      if (t < LOW) topsLow |= 1 << t;
      else if (t !== NONE) topsHigh |= 1 << (t - LOW);
    }
  }

  /** Column c takes what column (perm >> 2c) & 3 held. */
  function rearrange(p: Int32Array, q: number, perm: number): void {
    if (perm === IDENTITY) return;
    for (let c = 0; c < COLS; c++) {
      low[c] = p[q + c]!;
      high[c] = p[q + c + HIGH]!;
    }
    for (let c = 0; c < COLS; c++) {
      const x = (perm >>> (2 * c)) & 3;
      p[q + c] = low[x]!;
      p[q + c + HIGH] = high[x]!;
    }
  }

  /** A higher card of the suit of `t` is a top. */
  const beaten = (t: number) => ((topsLow & higherLow[t]!) | (topsHigh & higherHigh[t]!)) !== 0;

  /** Every lower card of the suit of `t` is discarded. */
  function lowest(p: Int32Array, q: number, t: number): boolean {
    const dealt = cards - p[q + STOCK]!;
    const l = p[q]! | p[q + 1]! | p[q + 2]! | p[q + 3]! | (dealt < LOW ? -1 << dealt : 0);
    const h = p[q + 4]! | p[q + 5]! | p[q + 6]! | p[q + 7]! | (-1 << Math.max(dealt - LOW, 0));
    return ((l & lowerLow[t]!) | (h & lowerHigh[t]!)) === 0;
  }

  /** The cards of column c from its highest one left on: all it can show. */
  function show(c: number): void {
    const t = keptHigh[c] !== 0 ? LOW + highBit(keptHigh[c]!) : highBit(keptLow[c]!);
    leftTop[c] = t;
    showLow[c] = t < LOW ? low[c]! & (-1 << t) : 0;
    showHigh[c] = t < LOW ? high[c]! : high[c]! & (-1 << (t - LOW));
  }

  /** isStuck in rules.ts: low and high are all a column was ever dealt, keptLow and keptHigh what can't be discarded. */
  function stuck(p: Int32Array, q: number): boolean {
    for (let c = 0; c < COLS; c++) {
      low[c] = keptLow[c] = p[q + c]!;
      high[c] = keptHigh[c] = p[q + c + HIGH]!;
      if ((low[c]! | high[c]!) === 0) return false;
      show(c);
    }
    for (let next = cards - p[q + STOCK]!; ; ) {
      for (let quiet = 0, c = 0; quiet < COLS; c = (c + 1) & 3) {
        const a = (c + 1) & 3;
        const b = (c + 2) & 3;
        const d = (c + 3) & 3;
        const l = showLow[a]! | showLow[b]! | showLow[d]!;
        const h = showHigh[a]! | showHigh[b]! | showHigh[d]!;
        quiet++;
        for (let t = leftTop[c]!; ((l & higherLow[t]!) | (h & higherHigh[t]!)) !== 0; t = leftTop[c]!) {
          if (t < LOW) keptLow[c]! ^= 1 << t;
          else keptHigh[c]! ^= 1 << (t - LOW);
          if ((keptLow[c]! | keptHigh[c]!) === 0) return false;
          show(c);
          quiet = 1;
        }
      }
      if (next === cards) break;
      for (let c = 0; c < COLS && next < cards; c++, next++) {
        if (next < LOW) {
          low[c]! |= 1 << next;
          keptLow[c]! |= 1 << next;
        } else {
          high[c]! |= 1 << (next - LOW);
          keptHigh[c]! |= 1 << (next - LOW);
        }
        show(c);
      }
    }
    return (keptLow[0]! | keptLow[1]! | keptLow[2]! | keptLow[3]!) !== acesLow || (keptHigh[0]! | keptHigh[1]! | keptHigh[2]! | keptHigh[3]!) !== acesHigh;
  }

  return {
    words: 9,
    keyWords: 5,

    load(s, p, q) {
      const { cols } = s;
      p.fill(0, q, q + 9);
      const order: number[] = [];
      for (let c = 0; c < COLS; c++) {
        for (let i = 0; i < cols.len[c]!; i++) {
          const at = order.push(cols.at(c, i)) - 1;
          if (at < LOW) p[q + c]! |= 1 << at;
          else p[q + c + HIGH]! |= 1 << (at - LOW);
        }
      }
      for (let i = s.stockLen - 1; i >= 0; i--) order.push(s.stock[i]!);
      cards = order.length;
      p[q + STOCK] = s.stockLen;
      acesLow = acesHigh = 0;
      // Up the suits, aces last: each card's lower cards are the ones before it.
      for (let suit = 0; suit < 4; suit++) {
        let l = 0;
        let h = 0;
        const ofSuit: number[] = [];
        for (let v = 1; v <= 13; v++) {
          const i = order.indexOf(suit * 13 + (v % 13));
          if (i < 0) continue; // discarded before the start
          ofSuit.push(i);
          lowerLow[i] = l;
          lowerHigh[i] = h;
          if (i < LOW) l |= 1 << i;
          else h |= 1 << (i - LOW);
          if (v < 13) continue;
          acesLow |= l & ~lowerLow[i]!;
          acesHigh |= h & ~lowerHigh[i]!;
        }
        for (const i of ofSuit) {
          higherLow[i] = l & ~lowerLow[i]! & (i < LOW ? ~(1 << i) : -1);
          higherHigh[i] = h & ~lowerHigh[i]! & (i < LOW ? -1 : ~(1 << (i - LOW)));
        }
      }
      return true;
    },

    moves(p, q, out, at) {
      readTops(p, q);
      let n = at;
      let depths = 0;
      let empty = -1;
      for (let c = COLS - 1; c >= 0; c--) {
        const l = p[q + c]!;
        const h = p[q + c + HIGH]!;
        const deep = (l & (l - 1)) | (h & (h - 1)) | (l !== 0 ? h : 0);
        if (deep !== 0) depths |= 2 << (2 * c);
        else if (tops[c] !== NONE) depths |= 1 << (2 * c);
        else empty = c;
      }
      for (let c = 0; c < COLS; c++) if (beaten(tops[c]!)) out[n++] = DISCARD | (c << 2);
      if (empty >= 0) {
        const last = greedy && p[q + STOCK] !== 0 ? COLS - 1 : empty;
        for (let c = 0; c < COLS; c++) {
          if (!(depths & (2 << (2 * c)))) continue;
          for (let to = empty; to <= last; to++) if (((depths >> (2 * to)) & 3) === 0) out[n++] = RELOCATE | (c << 2) | (to << 5) | (IDENTITY << 8);
        }
        if (relocations !== undefined) {
          const others = relocations[depths]!;
          for (let c = 0; others.length > 0 && c < COLS; c++) {
            if (depths & (2 << (2 * c))) for (let i = 0; i < others.length; i++) out[n++] = RELOCATE | (c << 2) | others[i]!;
          }
        }
      }
      const stock = p[q + STOCK]!;
      if (greedy) {
        if (stock > 0) out[n++] = deal(IDENTITY);
        return n - at;
      }
      const list = ((stock < COLS ? stock : COLS) << 8) | depths;
      for (let i = from[list]!, end = from[list + 1]!; i < end; i++) out[n++] = all[i]!;
      return n - at;
    },

    play(p, q, m) {
      const a = q + ((m >>> 2) & 7);
      if ((m & 3) === RELOCATE) rearrange(p, q, m >>> 8);
      switch (m & 3) {
        case DISCARD:
        case RELOCATE: {
          const second = p[a + HIGH] !== 0;
          const w = second ? a + HIGH : a;
          const bit = 1 << highBit(p[w]!);
          p[w]! ^= bit;
          if ((m & 3) === RELOCATE) p[q + ((m >>> 5) & 7) + (second ? HIGH : 0)] = bit;
          return;
        }
        default: {
          rearrange(p, q, m >>> 8);
          const stock = p[q + STOCK]!;
          const k = stock < COLS ? stock : COLS;
          for (let c = 0, i = cards - stock; c < k; c++, i++) {
            if (i < LOW) p[q + c]! |= 1 << i;
            else p[q + c + HIGH]! |= 1 << (i - LOW);
          }
          p[q + STOCK] = stock - k;
        }
      }
    },

    forced(p, q) {
      readTops(p, q);
      const any = greedy || p[q + STOCK] === 0;
      for (let c = 0; c < COLS; c++) {
        const t = tops[c]!;
        if (beaten(t) && (any || lowest(p, q, t))) return DISCARD | (c << 2);
      }
      return -1;
    },

    ...(!greedy && { dead: stuck }),

    // Aces never leave, so 48 discards leave exactly the four.
    won: (p, q) =>
      p[q + STOCK] === 0 && (p[q]! | p[q + 1]! | p[q + 2]! | p[q + 3]!) === acesLow && (p[q + 4]! | p[q + 5]! | p[q + 6]! | p[q + 7]!) === acesHigh,

    key(p, q, out, at) {
      let bare = false;
      for (let c = 0; c < COLS; c++) {
        low[c] = p[q + c]!;
        high[c] = p[q + c + HIGH]!;
        if ((low[c]! | high[c]!) === 0) bare = true;
      }
      if (bare && !greedy) {
        // Sort the columns of one or none, by card: a lone card is one bit, so
        // no two are equal, and the empties go first.
        for (let a = 1; a < COLS; a++) {
          const l = low[a]!;
          const h = high[a]!;
          if ((l & (l - 1)) | (h & (h - 1)) | (l !== 0 ? h : 0)) continue;
          let hole = a;
          for (let b = a - 1; b >= 0; b--) {
            const x = low[b]!;
            const y = high[b]!;
            if ((x & (x - 1)) | (y & (y - 1)) | (x !== 0 ? y : 0)) continue;
            if (y < h || (y === h && x <= l)) break;
            low[hole] = x;
            high[hole] = y;
            hole = b;
          }
          low[hole] = l;
          high[hole] = h;
        }
      }
      const oddL = low[1]! | low[3]!;
      const oddH = high[1]! | high[3]!;
      const topL = low[2]! | low[3]!;
      const topH = high[2]! | high[3]!;
      const onL = low[0]! | oddL | topL;
      const onH = high[0]! | oddH | topH;
      out[at] = onL | (((p[q + STOCK]! + 3) >> 2) << LOW);
      out[at + 1] = oddL | (onH << LOW);
      out[at + 2] = topL | ((onH >>> 4) << LOW);
      out[at + 3] = oddH | ((onH >>> 8) << 24);
      out[at + 4] = topH | ((onH >>> 16) << 24);
    },
  };
}
