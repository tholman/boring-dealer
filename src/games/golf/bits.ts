// Golf packed. One integer is the whole position, and so the key: seven column
// lengths (3 bits each), stock cards left, and the rank on the foundation.
// Two more carry the cards left in the columns, counted by rank, four bits a
// rank, so the rank-chain bound (dead) is a few adds over all ranks at once.
//
// Words: lengths | stock << 21 | foundation rank << 27 | columns' cards of odd
// rank | of even rank, with the number of cards left in all << 24.
//
// dead() in short. A card needs one a rank away played just before it: call
// the ones left (columns, stock, foundation top) its supply. A rank is starved
// when it has more cards in the columns than supply; so is a group of ranks,
// which is one sweep up them (shortGroup). And a run of ranks needs a card from
// outside to start on (noStart). A card can't follow one beneath it in its own
// column, so with u of those it needs a supply over u; u is fixed for the deal,
// and most are 0.

import { RANK } from '../../cards/cards.ts';
import type { GolfState } from './rules.ts';
import { neighbours } from '../../math/build.ts';
import type { BitGame } from '../../bit-game.ts';
import { COUNTS, EVEN, LEFT, ODD, short, shortGroup, noStart } from '../../bits/ranks.ts';

const COLS = 7;
const LENGTHS = (1 << (3 * COLS)) - 1;
const STOCK = 3 * COLS; // shift, 6 bits
const TOP = STOCK + 6; // shift, 4 bits
const BELOW_TOP = (1 << TOP) - 1;
const DRAW = 7;

export function golfBits(): BitGame<GolfState> {
  const MATCH = neighbours(false);
  // Fixed for a deal. By column << 3 | length: the top card.
  const rank = new Uint8Array(COLS << 3);
  const bit = new Int32Array(COLS << 3);
  const entry = new Int32Array(COLS << 3); // how soon to try it << 8 | column: they sort as the Game orders them
  // By stock cards left.
  const drawn = new Uint8Array(64);
  const stockOdd = new Int32Array(64);
  const stockEven = new Int32Array(64);
  let stockCards = 0;
  // Cards with u > 0: the most supply that is still too little, by rank, and each card.
  let mostOdd = 0;
  let mostEven = 0;
  let tight = 0;
  const tightCol = new Uint8Array(COLS * 5); // shift of the column's length
  const tightAt = new Uint8Array(COLS * 5);
  const tightOdd = new Int32Array(COLS * 5); // u + 1 in the rank's place
  const tightEven = new Int32Array(COLS * 5);

  return {
    words: 3,
    keyWords: 1,

    load(s, p, q) {
      const { cols } = s;
      let lengths = 0;
      let odd = 0;
      let even = 0;
      const most = new Uint8Array(14);
      tight = mostOdd = mostEven = 0;
      rank.fill(0);
      bit.fill(0);
      for (let c = 0; c < COLS; c++) {
        const len = cols.len[c]!;
        lengths |= len << (3 * c);
        for (let i = 0; i < len; i++) {
          const r = RANK[cols.at(c, i)]!;
          const k = (c << 3) | (i + 1);
          rank[k] = r;
          bit[k] = 1 << r;
          const run = i > 0 && MATCH[r]! & (1 << rank[k - 1]!) ? 1 : 0;
          entry[k] = ((16 - 10 * run - (i + 1)) << 8) | c;
          odd += ODD[r]!;
          even += EVEN[r]! + (1 << LEFT);
          let u = 0;
          for (let j = 1; j <= i; j++) if (MATCH[r]! & (1 << rank[(c << 3) | j]!)) u++;
          if (u === 0) continue;
          most[r] = Math.max(most[r]!, u + 1);
          tightCol[tight] = 3 * c;
          tightAt[tight] = i;
          tightOdd[tight] = ODD[r]! * (u + 1);
          tightEven[tight++] = EVEN[r]! * (u + 1);
        }
      }
      for (let r = 1; r <= 13; r++) {
        mostOdd += ODD[r]! * most[r]!;
        mostEven += EVEN[r]! * most[r]!;
      }
      stockCards = s.stock.length;
      for (let i = 0; i < stockCards; i++) {
        const r = RANK[s.stock[i]!]!;
        drawn[i + 1] = r;
        stockOdd[i + 1] = stockOdd[i]! + ODD[r]!;
        stockEven[i + 1] = stockEven[i]! + EVEN[r]!;
      }
      p[q] = lengths | (s.stockLen << STOCK) | (s.topRank << TOP);
      p[q + 1] = odd;
      p[q + 2] = even;
      return true;
    },

    moves(p, q, out, at) {
      const x = p[q]!;
      const top = x >>> TOP;
      const want = MATCH[top]!;
      let n = at;
      for (let c = 0, k = x; c < COLS << 3; c += 8, k >>>= 3) {
        const i = c | (k & 7);
        if (!(bit[i]! & want)) continue;
        const e = entry[i]!;
        let j = n++;
        for (; j > at && out[j - 1]! > e; j--) out[j] = out[j - 1]!;
        out[j] = e;
      }
      for (let i = at; i < n; i++) out[i] = (out[i]! & 7) | (top << 4);
      if ((x >>> STOCK) & 63) out[n++] = DRAW | (top << 4);
      return n - at;
    },

    play(p, q, m) {
      const x = p[q]!;
      const c = m & 15;
      if (c === DRAW) {
        p[q] = ((x & BELOW_TOP) - (1 << STOCK)) | (drawn[(x >>> STOCK) & 63]! << TOP);
        return;
      }
      const r = rank[(c << 3) | ((x >>> (3 * c)) & 7)]!;
      p[q] = ((x & BELOW_TOP) - (1 << (3 * c))) | (r << TOP);
      p[q + 1]! -= ODD[r]!;
      p[q + 2]! -= EVEN[r]! + (1 << LEFT);
    },

    /** Nothing to play: draw. */
    forced(p, q) {
      const x = p[q]!;
      if (((x >>> STOCK) & 63) === 0) return -1;
      let tops = 0;
      for (let c = 0, k = x; c < COLS << 3; c += 8, k >>>= 3) tops |= bit[c | (k & 7)]!;
      return tops & MATCH[x >>> TOP]! ? -1 : DRAW | ((x >>> TOP) << 4);
    },

    dead(p, q) {
      const x = p[q]!;
      const top = x >>> TOP;
      const stock = (x >>> STOCK) & 63;
      const odd = p[q + 1]!;
      const even = p[q + 2]! & COUNTS;
      // Cards left of each rank, then what each rank's neighbours add up to.
      const allOdd = odd + stockOdd[stock]! + ODD[top]!;
      const allEven = even + stockEven[stock]! + EVEN[top]!;
      const forOdd = allEven + (allEven << 4);
      const forEven = allOdd + (allOdd >>> 4);
      if (short(forOdd, odd) || short(forEven, even)) return true;
      if (shortGroup(odd, allEven, 0) || shortGroup(even, allOdd >>> 4, allOdd & 15) || noStart(odd, even, allOdd - odd, allEven - even)) return true;
      if (!short(forOdd, mostOdd) && !short(forEven, mostEven)) return false;
      for (let i = 0; i < tight; i++) {
        if (((x >>> tightCol[i]!) & 7) > tightAt[i]! && (short(forOdd, tightOdd[i]!) || short(forEven, tightEven[i]!))) return true;
      }
      return false;
    },

    won: (p, q) => (p[q]! & LENGTHS) === 0,

    score: (p, q) => 3 * (p[q + 2]! >>> LEFT) + 5 * (stockCards - ((p[q]! >>> STOCK) & 63)),

    key(p, q, out, at) {
      out[at] = p[q]!;
    },
  };
}
