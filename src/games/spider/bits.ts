// Spider packed. A position is ten small numbers, one per column, and how much
// stock is left. Every different column the search meets is written down once,
// in a dictionary (Piles), and from then on it is its number there: the same
// cards, the same ones face down, the same number, whichever copies they are.
//
// A column in the dictionary is another column plus what lies on top of it:
// one face-down card, or a whole run (its highest card and its length), always
// as long as it goes. So taking a run off is a look at the column under it,
// joining two runs is one search of the dictionary, and all that moves() and
// score() ask of a column is worked out once, when it is first met.
//
// Words: the ten columns | cards in the stock, runs home << 8. The key is the
// ten numbers and the deals left in the stock: in order of size, since columns
// are interchangeable, except for `proofs` while a deal is still to come. It is exact, for as long as the search lasts: load()
// starts the dictionary again.

import { RANK, SUIT } from '../../cards/cards.ts';
import type { SpiderScore, SpiderState } from './rules.ts';
import { MoveList } from '../../math/order.ts';
import type { BitGame } from '../../bit-game.ts';
import { lowBit } from '../../bits/words.ts';
import { EMPTY, KEY_WORDS, Piles, columnsKey, longer, FIRST } from '../../bits/piles.ts';

const COLS = 10;
const REST = 10;
const HOME = 1 << 8; // one run home, in the REST word
const STOCK = HOME - 1;
const RUNS = 8;

// A pile's code: the highest card of its top run | its length << 6, or one face-down card.
const DOWN = 1 << 10;
const LENGTH = 6;

// What moves() needs of a column, in one integer:
// rank of the top card | length of its run << 4 | suit << 8 | flags.
const ONLY_RUN = 1 << 10; // every face-up card is in the run
const HIDES = 1 << 11; // and a face-down card is under it

const SUIT_WHOLE = 0x3ffe; // ranks 1 to 13

export interface SpiderTuning {
  /** The game's DEAL move. */
  deal: number;
  score: SpiderScore;
  order: { same: number; diff: number; empty: number; reveal: number; down: number; split: number; deal: number; shift: number };
}

/** The key of ten columns that stay in their places: 22 bits each, the last three in what is left beside the others. */
function placesKey(p: Int32Array, q: number, deals: number, out: Int32Array, at: number): void {
  const x = p[q + 7]!;
  const y = p[q + 8]!;
  const z = p[q + 9]!;
  out[at] = p[q]! | (x << 22);
  out[at + 1] = p[q + 1]! | ((x >> 10) << 22);
  out[at + 2] = p[q + 2]! | (y << 22);
  out[at + 3] = p[q + 3]! | ((y >> 10) << 22);
  out[at + 4] = p[q + 4]! | (z << 22);
  out[at + 5] = p[q + 5]! | ((z >> 10) << 22);
  out[at + 6] = p[q + 6]! | ((x >> 20) << 22) | ((y >> 20) << 24) | ((z >> 20) << 26) | (deals << 28);
}

export function spiderBits(suits: number, proofs: boolean, maxMoves: number, { deal, score: W, order: P }: SpiderTuning): BitGame<SpiderState> {
  const list = new MoveList(maxMoves);
  // Fixed for a deal.
  const stock = new Uint8Array(104);
  // The dictionary, and per column in it:
  const piles = new Piles();
  let info = new Int32Array(FIRST);
  let left = new Int32Array(FIRST); // the column once its top run is gone, and the card under it turned up; of face-down cards, how many there are
  let value = new Int32Array(FIRST); // its part of the score
  // Scratch.
  const look = new Int32Array(COLS);
  const byRank = new Int32Array(16); // the columns whose top card has this rank, a bit each
  const bySuit = new Int32Array(4);
  const at = new Int32Array(COLS); // stuck(): each column, less what has moved off it
  const reach = new Int32Array(4); // stuck(): the ranks of each suit in reach

  function find(under: number, code: number): number {
    const fresh = piles.size;
    const id = piles.find(under, code);
    return id === fresh ? describe(id, under, code) : id;
  }

  /** Fills the tables for a column met for the first time. */
  function describe(id: number, under: number, code: number): number {
    if (id >= info.length) {
      info = longer(info, id * 2);
      left = longer(left, id * 2);
      value = longer(value, id * 2);
    }
    const onDown = (piles.code[under]! & DOWN) !== 0;
    const rest = under === EMPTY ? 0 : value[under]!;
    if (code & DOWN) {
      const n = under === EMPTY ? 0 : left[under]!;
      left[id] = n + 1;
      value[id] = rest + W.down[n < 4 ? n : 4]!;
      info[id] = RANK[code & 63]! | (1 << 4) | (SUIT[code & 63]! << 8); // for stuck(): a run of one, once it's turned up
      return id;
    }
    const high = code & 63;
    const n = code >> LENGTH;
    info[id] = (RANK[high]! - n + 1) | (n << 4) | (SUIT[high]! << 8) | (onDown ? ONLY_RUN | HIDES : under === EMPTY ? ONLY_RUN : 0);
    // A run ends where the next card doesn't fit, so two runs meet at a bad pair.
    const on = info[under]! & 15;
    const meets = onDown ? W.hides : under === EMPTY ? (RANK[high] === 13 ? -W.king : 0) : RANK[high]! + 1 === on ? W.desc : RANK[high]! > on ? W.over : W.drop;
    value[id] = rest + meets - W.same * (n - 1) - (n >= 10 ? W.long : 0);
    const after = onDown ? find(piles.under[under]!, (piles.code[under]! & 63) | (1 << LENGTH)) : under;
    left[id] = after;
    return id;
  }

  /** Column `on` with `n` more cards, `high` and down from it in suit. A whole suit stays, for play() to take home. */
  function put(on: number, high: number, n: number): number {
    const x = info[on]!;
    if (on !== EMPTY && (x & 15) === RANK[high]! + 1 && ((x >> 8) & 3) === SUIT[high]) {
      return find(piles.under[on]!, piles.code[on]! + (n << LENGTH));
    }
    return find(on, high | (n << LENGTH));
  }

  /** For a proof: every run, whole or in part, to the first empty column, and whole columns to each. */
  function allToEmpty(first: number, dealable: boolean): void {
    for (let a = 0; a < COLS; a++) {
      const x = look[a]!;
      const run = (x >> 4) & 15;
      for (let k = run; k >= 1; k--) {
        if (k === run && (x & (ONLY_RUN | HIDES)) === ONLY_RUN) {
          if (dealable) for (let e = first; e < COLS; e++) if (look[e] === 0) list.add(a | (e << 4) | (k << 8), P.shift);
        } else list.add(a | (first << 4) | (k << 8), k < run ? P.empty + P.split : x & ONLY_RUN ? P.empty - P.reveal : P.empty);
      }
    }
  }

  /** Puts column `id` at p[to], and its whole suits home. For a proof: in a hand-made layout one may lie under another. */
  function settle(p: Int32Array, to: number, rest: number, id: number): void {
    for (; whole(id); id = left[id]!) p[rest]! += HOME;
    p[to] = id;
  }

  /** isStuck in rules.ts, with a bit for each rank. A run that lands opens no new rank inside it, so runs move whole. */
  function stuck(p: Int32Array, q: number): boolean {
    if ((p[q + REST]! & STOCK) >= COLS) return false;
    let open = 0; // ranks a run could go onto
    reach.fill(0);
    for (let c = 0; c < COLS; c++) {
      const id = p[q + c]!;
      if (id === EMPTY) return false;
      const x = info[id]!;
      at[c] = id;
      open |= 1 << (x & 15);
      reach[(x >> 8) & 3]! |= ((1 << ((x >> 4) & 15)) - 1) << (x & 15);
    }
    for (let before = 0; before !== open; ) {
      before = open;
      for (let c = 0; c < COLS; c++) {
        let id = at[c]!;
        let x = info[id]!;
        while ((open >> ((x & 15) + ((x >> 4) & 15))) & 1) {
          id = piles.under[id]!;
          if (id === EMPTY) return false;
          x = info[id]!;
          open |= 1 << (x & 15);
          reach[(x >> 8) & 3]! |= ((1 << ((x >> 4) & 15)) - 1) << (x & 15);
        }
        at[c] = id;
      }
    }
    return reach[0] !== SUIT_WHOLE && reach[1] !== SUIT_WHOLE && reach[2] !== SUIT_WHOLE && reach[3] !== SUIT_WHOLE;
  }

  const whole = (id: number) => ((info[id]! >> 4) & 15) === 13;

  return {
    words: 11,
    keyWords: KEY_WORDS,

    load(s, p, q) {
      const { cols } = s;
      piles.clear();
      info[EMPTY] = 0;
      value[EMPTY] = -W.empty;
      for (let c = 0; c < COLS; c++) {
        let id = EMPTY;
        const down = cols.down[c]!;
        for (let i = 0; i < cols.len[c]!; i++) {
          const card = cols.at(c, i);
          id = i < down ? find(id, card | DOWN) : i === down ? find(id, card | (1 << LENGTH)) : put(id, card, 1);
        }
        p[q + c] = id;
      }
      stock.set(s.stock);
      p[q + REST] = s.stockLen | (s.home * HOME);
      return true;
    },

    moves(p, q, out, at) {
      byRank.fill(0);
      bySuit.fill(0);
      let firstEmpty = -1;
      const known = info;
      for (let c = 0; c < COLS; c++) {
        const x = known[p[q + c]!]!;
        look[c] = x;
        if (x === 0) {
          if (firstEmpty < 0) firstEmpty = c;
          continue;
        }
        byRank[x & 15]! |= 1 << c;
        bySuit[(x >> 8) & 3]! |= 1 << c;
      }
      for (let a = 0; a < COLS; a++) {
        const x = look[a]!;
        if (x === 0) continue;
        const low = x & 15;
        const run = (x >> 4) & 15;
        const suit = (x >> 8) & 3;
        const reveal = x & ONLY_RUN ? P.reveal : 0;
        // Part of the run goes onto its own suit (for a proof, any), the whole of it onto any.
        let to = 0;
        for (let r = low + 1; r < low + run; r++) to |= byRank[r]!;
        to = (proofs ? to : to & bySuit[suit]!) | byRank[low + run]!;
        for (; to !== 0; to &= to - 1) {
          const b = lowBit(to);
          const y = look[b]!;
          const count = (y & 15) - low;
          if (!proofs) {
            if (count < run) {
              if (byRank[(y & 15) + 1] === 0) continue; // what it uncovers has nowhere to go
            } else if ((x & ONLY_RUN) === 0 && ((y >> 8) & 3) !== suit) {
              const under = known[left[p[q + a]!]!]!;
              const on = under & 15;
              let goes = on !== (y & 15); // from one card to another just like it?
              for (let r = on + ((under >> 4) & 15); !goes && r > on; r--) goes = byRank[r] !== 0;
              if (!goes) continue;
            }
          }
          let rate = ((y >> 8) & 3) === suit ? P.same : P.diff;
          if (count < run) rate += P.split;
          else if (reveal) rate -= x & HIDES ? reveal + P.down : reveal;
          list.add(a | (b << 4) | (count << 8), rate);
        }
      }
      // These all rate below the moves above: added after them, there is little left to sort.
      const dealable = (p[q + REST]! & STOCK) >= COLS;
      if (proofs) {
        if (firstEmpty >= 0) allToEmpty(firstEmpty, dealable);
        else if (dealable) list.add(deal, P.deal);
      } else if (firstEmpty >= 0) {
        for (let a = 0; a < COLS; a++) {
          const x = look[a]!;
          if (x === 0 || (x & (ONLY_RUN | HIDES)) === ONLY_RUN) continue;
          list.add(a | (firstEmpty << 4) | (((x >> 4) & 15) << 8), x & ONLY_RUN ? P.empty - P.reveal : P.empty);
        }
        if (suits === 1) {
          for (let a = 0; a < COLS; a++) {
            for (let k = ((look[a]! >> 4) & 15) - 1; k >= 1; k--) {
              if (byRank[(look[a]! & 15) + k + 1] !== 0) list.add(a | (firstEmpty << 4) | (k << 8), P.empty + P.split);
            }
          }
        }
      } else if (dealable) list.add(deal, P.deal);
      return list.writeTo(out, at);
    },

    play(p, q, m) {
      if (m === deal) {
        const top = (p[q + REST]! & STOCK) - 1;
        p[q + REST]! -= COLS;
        for (let c = 0; c < COLS; c++) {
          const id = put(p[q + c]!, stock[top - c]!, 1);
          if (proofs) {
            settle(p, q + c, q + REST, id);
            continue;
          }
          if (whole(id)) p[q + REST]! += HOME;
          p[q + c] = whole(id) ? left[id]! : id;
        }
        return;
      }
      const from = q + (m & 15);
      const to = q + ((m >> 4) & 15);
      const n = m >> 8;
      const a = p[from]!;
      const code = piles.code[a]!;
      const run = code >> LENGTH;
      p[from] = n === run ? left[a]! : find(piles.under[a]!, code - (n << LENGTH));
      const id = put(p[to]!, (code & 63) - (run - n), n);
      if (proofs) {
        settle(p, from, q + REST, p[from]!);
        settle(p, to, q + REST, id);
        return;
      }
      if (whole(id)) p[q + REST]! += HOME;
      p[to] = whole(id) ? left[id]! : id;
    },

    won: (p, q) => p[q + REST]! >= RUNS * HOME,
    dead: stuck,

    score(p, q) {
      const rest = p[q + REST]!;
      let sum = W.run * (RUNS - (rest >> 8)) + W.stock * (((rest & STOCK) / COLS) | 0);
      const known = value; // a local: the compiler can't tell that `value` stays put
      for (let c = q; c < q + COLS; c++) sum += known[p[c]!]!;
      if (proofs && (rest & STOCK) >= COLS) for (let c = q; c < q + COLS; c++) if (p[c] === EMPTY) sum += W.empty + W.fill;
      return sum;
    },

    key(p, q, out, at) {
      const deals = (p[q + REST]! & STOCK) / COLS;
      if (proofs && deals >= 1) placesKey(p, q, deals, out, at);
      else columnsKey(p, q, deals, out, at);
    },
  };
}
