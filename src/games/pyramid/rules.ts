// Pyramid: 28 cards face up in a seven-row pyramid, the other 24 in a stock
// that is dealt one card at a time onto the waste, once through. A card is
// exposed when both cards that cover it (the two diagonally below) are gone.
// Exposed cards and the waste top are removed in pairs that sum to 13 (Ace 1,
// Jack 11, Queen 12), a King alone. The pyramid cleared wins.
//
// Layout: tableau (28 piles, row by row: r1c1, r2c1, r2c2, ...; at most one
// card each), stock (1 pile, bottom first: the top, the last card, deals
// first), waste (1 pile, top last), discard (1 pile, removed cards, ignored).
//
// Rules as card.toys has them: a pair is two exposed pyramid cards, or an
// exposed pyramid card and the waste top. The stock top does not pair with
// the waste top, and the waste is never turned over again. Left out: nothing.
// Kings and certain forced pairs are played at once (see forced()).
//
// The position is the set of pyramid cards left, how far the stock has been
// dealt, and the waste stack: nothing else changes what can happen.

import { pyramidBits } from './bits.ts';
import { hopeless } from './hopeless.ts';
import { BitSearch } from '../../search/bit-search.ts';
import { inWasm } from '../../search/wasm.ts';
import { pyramidWasm } from './wasm.ts';
import { NO_CARD, RANK, formatCard, type Card } from '../../cards/cards.ts';
import { dealing, empty, pack } from '../../cards/deck.ts';
import { checkGroups, checkPack, readGroup, type Layout } from '../../cards/layout.ts';
import { pile, type Step } from '../../cards/step.ts';
import type { Game, Weights } from '../../game.ts';
import { Hasher, type Hash64 } from '../../math/hash.ts';

const N = 28;
const WEIGHTS: Weights = { score: 1, depth: 0, doubt: 300 };

export type PyramidGroup = 'tableau' | 'stock' | 'waste' | 'discard';
export type PyramidLayout = Layout<PyramidGroup>;

export interface PyramidState {
  slots: Uint8Array; // the card dealt to each pyramid slot (never changes)
  mask: number; // bit i set while slot i still holds its card
  left: number; // bits set in mask
  stock: Uint8Array; // stock in dealing order
  stockLen: number; // cards in the stock, dealt or not
  dealt: number; // cards dealt so far
  waste: Uint8Array; // waste stack, top last
  wasteLen: number;
  inPlay: Int8Array; // cards of each rank still in play (pyramid, stock, waste)
}

// Move: kind | a << 4 | b << 9, where a and b are pyramid slots (unused: 0).
// Undo token: the move, plus the waste card (<< 20) for a move that takes the
// waste top.
const DRAW = 0; // stock to waste
const PP = 1; // pyramid a with pyramid b
const PW = 2; // pyramid a with the waste top
const KP = 3; // king alone, pyramid a
const KW = 4; // king alone, waste top
const mv = (kind: number, a: number, b: number) => kind | (a << 4) | (b << 9);
const KIND = (m: number) => m & 15;
const A = (m: number) => (m >>> 4) & 31;
const B = (m: number) => (m >>> 9) & 31;
const WASTE_CARD = (t: number) => (t >>> 20) & 63;

// COVER[i]: the two slots diagonally below slot i; it is exposed once both are gone.
const COVER = new Int32Array(N);
// REL[i]: slot i, everything that covers it and everything it covers.
const REL = new Int32Array(N);
{
  const rowStart = (r: number) => (r * (r - 1)) / 2;
  const below: number[][] = Array.from({ length: N }, () => []);
  for (let r = 1; r < 7; r++) {
    for (let c = 0; c < r; c++) below[rowStart(r) + c]!.push(rowStart(r + 1) + c, rowStart(r + 1) + c + 1);
  }
  for (let i = 0; i < N; i++) for (const j of below[i]!) COVER[i]! |= 1 << j;
  const reach = (i: number): number => {
    let m = 1 << i;
    for (const j of below[i]!) m |= reach(j);
    return m;
  };
  for (let i = 0; i < N; i++) {
    const d = reach(i);
    REL[i]! |= d;
    for (let j = 0; j < N; j++) if (d & (1 << j)) REL[j]! |= 1 << i;
  }
}

/** Most disjoint pairs between slots in `ma` and slots in `mb` that are not related (neither covers the other). */
function maxPairs(ma: number, mb: number): number {
  if (ma === 0 || mb === 0) return 0;
  const i = 31 - Math.clz32(ma);
  const rest = ma & ~(1 << i);
  let best = maxPairs(rest, mb);
  let cand = mb & ~REL[i]!;
  while (cand !== 0) {
    const j = 31 - Math.clz32(cand);
    cand &= ~(1 << j);
    const v = 1 + maxPairs(rest, mb & ~(1 << j));
    if (v > best) best = v;
  }
  return best;
}

function popcount(x: number): number {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

export function pyramid(): Game<PyramidState, PyramidGroup> {
  const hasher = new Hasher();
  // Longest move list: draw, N kings, N(N-1)/2 pairs, N with the waste top.
  const maxMoves = 1 + N + (N * (N - 1)) / 2 + N + 1;
  const exposedSlots = new Int32Array(N); // scratch: exposed slots, per call to moves()
  const slotsByRank = new Int32Array(14); // pyramid slots left, by rank
  const available = new Int32Array(14); // stock and reachable waste cards, by rank

  const exposed = (s: PyramidState, i: number) => (s.mask & (1 << i)) !== 0 && (s.mask & COVER[i]!) === 0;

  let wasteCut = 0; // set by analyse(): waste cards below this index can never leave

  /** Fills slotsByRank/available/wasteCut for the position; true when the pyramid can no longer be cleared. */
  function analyse(s: PyramidState): boolean {
    slotsByRank.fill(0);
    available.fill(0);
    for (let i = 0; i < N; i++) if (s.mask & (1 << i)) slotsByRank[RANK[s.slots[i]!]!]! |= 1 << i;
    for (let i = s.dealt; i < s.stockLen; i++) available[RANK[s.stock[i]!]!]!++;
    // Waste, top down: a card with no partner left in the pyramid never leaves
    // and shuts out everything under it.
    wasteCut = 0;
    for (let i = s.wasteLen - 1; i >= 0; i--) {
      const r = RANK[s.waste[i]!]!;
      if (r !== 13 && slotsByRank[13 - r] === 0) {
        wasteCut = i + 1;
        break;
      }
      available[r]!++;
    }
    // Per rank pair: the pyramid cards left that no stock card can pair with
    // must pair with each other, and only unrelated slots can.
    for (let r = 1; r < 7; r++) {
      const ma = slotsByRank[r]!;
      const mb = slotsByRank[13 - r]!;
      const a = popcount(ma);
      const b = popcount(mb);
      const need = Math.max(a - available[13 - r]!, b - available[r]!, 0);
      if (a > b + available[13 - r]! || b > a + available[r]!) return true;
      if (need === 0) continue;
      if (maxPairs(ma, mb) < need) return true;
    }
    return false;
  }

  /**
   * Call after analyse(). Plays an easier game to the end: a card that has ever been open stays there
   * to be paired with, over and over, and the undealt stock is all in your hand. If cards are left even
   * then, they hold each other in: a 9 whose only 4 lies under a Queen whose only Ace lies under the 9.
   */
  function locked(s: PyramidState): boolean {
    let left = s.mask;
    let seen = 0; // cards that have been open
    let waste = s.wasteLen; // cards of it not taken yet
    const inHand = (r: number): boolean => {
      for (let i = s.dealt; i < s.stockLen; i++) if (RANK[s.stock[i]!] === r) return true;
      for (let i = Math.max(waste - 1, wasteCut); i < s.wasteLen; i++) if (RANK[s.waste[i]!] === r) return true;
      return false;
    };
    for (;;) {
      const before = seen;
      for (let i = 0; i < N; i++) if (left & (1 << i) && (left & COVER[i]!) === 0) seen |= 1 << i;
      if (seen === before) return left !== 0;
      for (; waste > wasteCut; waste--) {
        const r = RANK[s.waste[waste - 1]!]!;
        if (r !== 13 && (slotsByRank[13 - r]! & seen) === 0) break;
      }
      for (let i = 0; i < N; i++) {
        if (!(left & seen & (1 << i))) continue;
        const r = RANK[s.slots[i]!]!;
        if (r === 13 || inHand(13 - r) || slotsByRank[13 - r]! & seen & ~REL[i]!) left ^= 1 << i;
      }
      if (left === 0) return false;
    }
  }

  const game: Game<PyramidState, PyramidGroup> = {
    id: 'pyramid',
    groups: ['tableau', 'stock', 'waste', 'discard'],
    stock: { to: 'waste', count: 1 },
    maxMoves,
    maxStates: 5_000,
    grading: { by: 'search', cuts: [78, 310] },
    search: inWasm(pyramidWasm(WEIGHTS), BitSearch),
    bits: pyramidBits(REL),

    weights: WEIGHTS,
    hopeless: ({ slots, mask, stock, stockLen, dealt, waste, wasteLen }) =>
      hopeless({ slots, mask, cover: COVER, stock: [...waste.subarray(0, wasteLen), ...stock.subarray(dealt, stockLen)], dealt: wasteLen }),

    /** 28 face up, row by row from the apex; 24 to the stock. */
    ...dealing(pack(), (d) => {
      const tableau = Array.from({ length: N }, () => [d.next(true)]);
      return { tableau, stock: [d.rest(false)], waste: empty(1), discard: empty(1) };
    }),

    load(layout: PyramidLayout): PyramidState {
      checkGroups(layout, game.groups);
      const tableau = readGroup(layout, 'tableau', N);
      const stock = readGroup(layout, 'stock', 1)[0]!;
      const waste = readGroup(layout, 'waste', 1)[0]!;
      const discard = readGroup(layout, 'discard', 1)[0]!;
      checkPack([...tableau, stock, waste, discard], 1);
      const s: PyramidState = {
        slots: new Uint8Array(N).fill(NO_CARD),
        mask: 0,
        left: 0,
        stock: new Uint8Array(52),
        stockLen: stock.cards.length,
        dealt: 0,
        waste: new Uint8Array(52),
        wasteLen: waste.cards.length,
        inPlay: new Int8Array(14),
      };
      tableau.forEach((p, i) => {
        if (p.cards.length > 1) throw new Error('boring-dealer: a pyramid slot holds one card');
        if (p.cards.length) {
          s.slots[i] = p.cards[0]!;
          s.mask |= 1 << i;
          s.left++;
          s.inPlay[RANK[p.cards[0]!]!]!++;
        }
      });
      stock.cards.forEach((c, i) => {
        s.stock[stock.cards.length - 1 - i] = c;
        s.inPlay[RANK[c]!]!++;
      });
      waste.cards.forEach((c, i) => {
        s.waste[i] = c;
        s.inPlay[RANK[c]!]!++;
      });
      return s;
    },

    moves(s, out, at) {
      let n = at;
      let exposedCount = 0;
      for (let i = 0; i < N; i++) if (exposed(s, i)) exposedSlots[exposedCount++] = i;
      const wasteRank = s.wasteLen > 0 ? RANK[s.waste[s.wasteLen - 1]!]! : 0;
      // Pairs with the waste top first (they also uncover the waste), then
      // pyramid pairs, then the draw. Generation order is the order tried.
      if (wasteRank && wasteRank !== 13) {
        for (let x = 0; x < exposedCount; x++) {
          const i = exposedSlots[x]!;
          if (RANK[s.slots[i]!] === 13 - wasteRank) out[n++] = mv(PW, i, 0);
        }
      }
      for (let x = 0; x < exposedCount; x++) {
        const i = exposedSlots[x]!;
        const ri = RANK[s.slots[i]!]!;
        if (ri === 13) {
          out[n++] = mv(KP, i, 0);
          continue;
        }
        for (let y = x + 1; y < exposedCount; y++) {
          const j = exposedSlots[y]!;
          if (RANK[s.slots[j]!]! === 13 - ri) out[n++] = mv(PP, i, j);
        }
      }
      if (wasteRank === 13) out[n++] = mv(KW, 0, 0);
      if (s.dealt < s.stockLen) out[n++] = mv(DRAW, 0, 0);
      return n - at;
    },

    play(s, m) {
      switch (KIND(m)) {
        case DRAW: {
          s.waste[s.wasteLen++] = s.stock[s.dealt++]!;
          return m;
        }
        case PP: {
          const a = A(m);
          const b = B(m);
          s.mask &= ~((1 << a) | (1 << b));
          s.left -= 2;
          s.inPlay[RANK[s.slots[a]!]!]!--;
          s.inPlay[RANK[s.slots[b]!]!]!--;
          return m;
        }
        case PW: {
          const a = A(m);
          const c = s.waste[--s.wasteLen]!;
          s.mask &= ~(1 << a);
          s.left--;
          s.inPlay[RANK[s.slots[a]!]!]!--;
          s.inPlay[RANK[c]!]!--;
          return m | (c << 20);
        }
        case KP: {
          const a = A(m);
          s.mask &= ~(1 << a);
          s.left--;
          s.inPlay[13]!--;
          return m;
        }
        default: {
          const c = s.waste[--s.wasteLen]!;
          s.inPlay[13]!--;
          return m | (c << 20);
        }
      }
    },

    undo(s, m) {
      switch (KIND(m)) {
        case DRAW:
          s.dealt--;
          s.wasteLen--;
          break;
        case PP: {
          const a = A(m);
          const b = B(m);
          s.mask |= (1 << a) | (1 << b);
          s.left += 2;
          s.inPlay[RANK[s.slots[a]!]!]!++;
          s.inPlay[RANK[s.slots[b]!]!]!++;
          break;
        }
        case PW: {
          const a = A(m);
          const c = WASTE_CARD(m);
          s.waste[s.wasteLen++] = c;
          s.mask |= 1 << a;
          s.left++;
          s.inPlay[RANK[s.slots[a]!]!]!++;
          s.inPlay[RANK[c]!]!++;
          break;
        }
        case KP: {
          s.mask |= 1 << A(m);
          s.left++;
          s.inPlay[13]!++;
          break;
        }
        default:
          s.waste[s.wasteLen++] = WASTE_CARD(m);
          s.inPlay[13]!++;
      }
    },

    forced(s) {
      // A lone King never hurts to take: nothing else can use it, and it
      // only uncovers cards. A pair whose two ranks have no other card left
      // is each card's only partner.
      if (s.wasteLen > 0 && RANK[s.waste[s.wasteLen - 1]!] === 13) return mv(KW, 0, 0);
      let wi = -1;
      for (let i = 0; i < N; i++) {
        if (!exposed(s, i)) continue;
        const r = RANK[s.slots[i]!]!;
        if (r === 13) return mv(KP, i, 0);
        if (s.inPlay[r] === 1 && s.inPlay[13 - r] === 1) {
          if (s.wasteLen > 0 && RANK[s.waste[s.wasteLen - 1]!] === 13 - r) wi = i;
          else
            for (let j = i + 1; j < N; j++) {
              if (exposed(s, j) && RANK[s.slots[j]!] === 13 - r) return mv(PP, i, j);
            }
        }
      }
      return wi >= 0 ? mv(PW, wi, 0) : -1;
    },

    won: (s) => s.mask === 0,

    dead: (s) => analyse(s) || locked(s),

    score(s) {
      // Cards left, and waste cards that could still go. Counting those wins a tenth more deals in 2,000 positions.
      analyse(s);
      return 4 * s.left + 3 * (s.wasteLen - wasteCut);
    },

    hash(s, out: Hash64) {
      analyse(s);
      hasher.begin(s.dealt).add(s.mask).addRange(s.waste, wasteCut, s.wasteLen).end(out);
    },

    steps(_, m, out: Step[]) {
      const slot = (i: number) => pile('tableau', i);
      const waste = pile('waste');
      switch (KIND(m)) {
        case DRAW:
          out.push({ type: 'deal' });
          break;
        case PP:
          out.push({ type: 'remove', piles: [slot(A(m)), slot(B(m))] });
          break;
        case PW:
          out.push({ type: 'remove', piles: [slot(A(m)), waste] });
          break;
        case KP:
          out.push({ type: 'remove', piles: [slot(A(m))] });
          break;
        default:
          out.push({ type: 'remove', piles: [waste] });
      }
    },

    dump(s) {
      const rows: string[] = [];
      for (let r = 0, i = 0; r < 7; r++) {
        const row: string[] = [];
        for (let c = 0; c <= r; c++, i++) row.push(s.mask & (1 << i) ? formatCard(s.slots[i]! as Card).padStart(3) : ' --');
        rows.push(row.join(' '));
      }
      const stock = Array.from(s.stock.subarray(s.dealt, s.stockLen), (c) => formatCard(c)).join(' ');
      const waste = Array.from(s.waste.subarray(0, s.wasteLen), (c) => formatCard(c)).join(' ');
      return `${rows.join('\n')}\nwaste: ${waste}\nstock (next first): ${stock}`;
    },
  };
  return game;
}
