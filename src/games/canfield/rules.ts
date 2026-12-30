// Canfield: four columns, a reserve of 13, and foundations by suit that start
// from the rank of one card dealt to them and go round past the King. Columns
// build down in alternating colours, an Ace holding a King; any part of a
// column moves. An empty column is filled from the reserve at once, and once
// the reserve is gone by any card or run. The stock is dealt three at a time
// to the waste, with no limit on passes. Nothing comes back from a foundation.
//
// Layout: tableau (4, all face up), reserve (1, its top is the last card),
// stock (1, top last), waste (1, top last), foundation (4, SUITS order, one
// card at least, which says where they all start).
//
// A column starts from one card and only ever gets cards that fit, so it is
// always a single run. Filling a column is a move of its own, the only one
// there is while it can be made, and forced.
//
// The talon is Klondike's: stock and waste are one list in draw order, `drawn`
// of them in the waste, and a talon move is "draw until this card is on top,
// then play it".
//
// Nothing that matters is left out, so an exhausted search is a proof. What is
// skipped, and why that is safe:
//
// - Twins. Two face-up cards of one rank and colour hold the same cards, so
//   trading what lies on them changes nothing: any line from one position works
//   from the other, with at most a swap added before one of the two goes home.
//   So a position is what is home, the reserve, the talon and the bottom card
//   of each column, in any order. A card lands on the first column that fits,
//   and a part of a run moves to its twin's other half only to let the card
//   under it go home, which TH does in one move.
//   One catch. A column can grow so long that it holds the very card it could move onto. Then it matters
//   which twin holds what, so a search that met one proves nothing: blurs() says so. It takes ROUND cards.
// - Splitting a run into an empty column, but for the same reason, and only when
//   there's no such half to go to. The only cards that could land on what it
//   uncovers are twins of the one that left, and they may as well go to the empty column.
// - Moving a whole column to an empty one.
// - Safe autoplay (forced): a card goes home from a column or the reserve once
//   both cards that could lie on it are home.
// - Lost positions: isStuck, below.

import { canfieldBits } from './bits.ts';
import { BitSearch } from '../../search/bit-search.ts';
import { inWasm } from '../../search/wasm.ts';
import { canfieldWasm } from './wasm.ts';
import { NO_CARD, RANK, RED, SUIT, formatCard, type Card } from '../../cards/cards.ts';
import { dealing, empty, pack } from '../../cards/deck.ts';
import { checkGroups, checkPack, readGroup, type Layout } from '../../cards/layout.ts';
import { moveStep, pile, type PileRef } from '../../cards/step.ts';
import type { Game, Weights } from '../../game.ts';
import { Columns } from '../../math/columns.ts';
import { Hasher } from '../../math/hash.ts';
import { MoveList } from '../../math/order.ts';

export type CanfieldGroup = 'tableau' | 'reserve' | 'stock' | 'waste' | 'foundation';
export type CanfieldLayout = Layout<CanfieldGroup>;

export interface CanfieldState {
  /** The rank the foundations start from. */
  base: number;
  cols: Columns;
  /** Cards home per suit. */
  home: Uint8Array;
  reserve: Uint8Array; // top last
  reserveLen: number;
  talon: Uint8Array; // stock + waste in draw order
  talonLen: number;
  drawn: number; // the waste is talon[0..drawn)
}

const COLS = 4;
const DRAW = 3;
const TALON_MAX = 52;
const MAX_MOVES = 256;
/** Ranks and colours both go round: in a column this long the bottom card fits a card of its own column. */
const ROUND = 26;

// Move: kind | from << 3 | to << 9 | count << 11.
//   TF  column `from`'s top goes home
//   RF  the reserve's top goes home
//   PF  talon position `from` (1-based) goes home
//   TT  the top `count` cards of column `from` onto column `to`
//   RT  the reserve's top onto column `to`
//   PT  talon position `from` onto column `to`
//   TH  the top `count` cards of `from` onto `to`, and the card they lay on goes home
// Undo token: the move, plus the cards drawn before (<< 16) and the card that went home or left the talon (<< 22).
const TF = 0;
const RF = 1;
const PF = 2;
const TT = 3;
const RT = 4;
const PT = 5;
const TH = 6;
const mv = (kind: number, from: number, to: number, count: number) => kind | (from << 3) | (to << 9) | (count << 11);
const KIND = (m: number) => m & 7;
const FROM = (m: number) => (m >>> 3) & 63;
const TO = (m: number) => (m >>> 9) & 3;
const COUNT = (m: number) => (m >>> 11) & 63;
const DRAWN = (t: number) => (t >>> 16) & 63;
const CARD = (t: number) => (t >>> 22) & 63;

/** What a position costs: the sum of these. Lower is nearer to a win. */
export interface CanfieldScore {
  /** A card not home. */
  home: number;
  /** A card in the reserve. */
  reserve: number;
  /** A card in the talon. */
  talon: number;
  /** The next card of a suit, left in the talon. */
  next: number;
  /** The next card of a suit, for each card lying on it in the reserve. */
  under: number;
  /** Off, when the reserve's second card could go somewhere once the first is gone: home, onto a column, or onto the first. */
  second: number;
}

// Found by a machine, on deals no test uses: 10,373 of 12,000 fresh ones won, where the numbers before won 10,288.
const SCORE: CanfieldScore = { home: -3, reserve: 227, talon: 30, next: 29, under: 19, second: 130 };
const WEIGHTS: Weights = { score: 1, depth: 0, beam: 1, tries: 13, shake: 22, worn: 988, mood: 160, back: 50, glooms: [{ at: 1_000, score: 2_700, most: 10_000 }, { at: 4_000, score: 1_900, most: 8_000 }] };

/** `card` goes on `under`: a rank lower, a King on an Ace, the other colour. */
const fits = (card: Card, under: Card): boolean => RED[card] !== RED[under] && RANK[under] === (RANK[card]! % 13) + 1;

/**
 * Can some card never get home, whatever happens? Frees all that could ever come free,
 * as if a card that got somewhere were still where it was too, until no more does.
 * Whatever can really happen is in there, so a card that isn't home by then never will be.
 *
 * - Once a column could come empty, all is well: the reserve can go there card by card, then
 *   anything can, and everything comes free. So it's lost only if no bottom card can ever leave.
 * - A card in a column can leave when it could go home, or onto a card that comes open
 *   other than the one it's on. Then the card under it is open.
 * - The reserve goes from the top: home, or onto an open card.
 * - The talon gives every third card, from the start and from where it stands. Taking one
 *   shows the one before it. A card comes round once enough before it could be taken: one
 *   for those a place too far, two for the rest.
 */
export function isStuck({ base, cols, home, reserve, reserveLen, talon, talonLen, drawn }: CanfieldState): boolean {
  const NOTHING = 0;
  const FOOT = 1; // the bottom of a column
  const on = new Uint8Array(52).fill(NO_CARD); // the card it lies on in its column
  const table = new Uint8Array(52); // in a column, and FOOT for the lowest
  const open = new Uint8Array(52); // on the table with nothing on it, some time
  const goes = new Uint8Array(52); // could go home
  const up = Uint8Array.from(home);
  const near = new Uint8Array(talonLen); // talon cards that could come up
  const taken = new Uint8Array(talonLen);
  let left = reserveLen;
  for (let c = 0; c < COLS; c++) {
    const n = cols.len[c]!;
    if (n === 0) return false;
    open[cols.at(c, n - 1)] = 1;
    for (let i = 0; i < n; i++) {
      table[cols.at(c, i)] = i === 0 ? FOOT : FOOT + 1;
      if (i > 0) on[cols.at(c, i)] = cols.at(c, i - 1);
    }
  }
  for (let i = 0; i < talonLen; i++) near[i] = +(i % DRAW === DRAW - 1 || i === talonLen - 1 || (i >= drawn - 1 && (i + 1 - drawn) % DRAW === 0 && drawn > 0));
  const lands = (c: Card): boolean => {
    for (let under = 0; under < 52; under++) if (open[under] && under !== on[c] && fits(c, under)) return true;
    return false;
  };
  for (;;) {
    let more = false;
    const opens = (c: Card) => {
      if (!open[c]) open[c] = +(more = true);
    };
    for (let suit = 0; suit < 4; suit++) {
      for (; up[suit]! < 13; up[suit]!++) {
        const c = suit * 13 + ((base - 1 + up[suit]!) % 13);
        const at = talon.subarray(0, talonLen).indexOf(c);
        if (!open[c] && !(left > 0 && reserve[left - 1] === c) && !(at >= 0 && near[at])) break;
        goes[c] = +(more = true);
      }
    }
    for (let c = 0; c < 52; c++) {
      if (table[c] === NOTHING || (!goes[c] && !lands(c))) continue;
      if (table[c] === FOOT) return false;
      opens(on[c]!);
    }
    for (let i = reserveLen - 1; i >= 0 && i >= left - 1; i--) {
      const c = reserve[i]!;
      const there = lands(c);
      if (there) opens(c);
      if (i === left - 1 && (there || goes[c])) {
        left--;
        more = true;
      }
    }
    for (let i = 0, before = 0; i < talonLen; before += taken[i++]!) {
      const c = talon[i]!;
      const shown = (i + 1 < talonLen && taken[i + 1]) || (i % DRAW !== DRAW - 1 && before > i % DRAW);
      if (!near[i] && shown) near[i] = +(more = true);
      if (!near[i]) continue;
      const there = lands(c);
      if (there) opens(c);
      if (!taken[i] && (there || goes[c])) taken[i] = +(more = true);
    }
    if (!more) return true;
  }
}

export function canfield(): Game<CanfieldState, CanfieldGroup> {
  const hasher = new Hasher();
  const list = new MoveList(MAX_MOVES);
  const reachP = new Uint8Array(64);

  /** How many of its suit go home before `card`. */
  const place = (s: CanfieldState, card: Card): number => (RANK[card]! - s.base + 13) % 13;
  const goesHome = (s: CanfieldState, card: Card): boolean => s.home[SUIT[card]!] === place(s, card);
  /** Both cards that could lie on `card` are home. */
  const bare = (s: CanfieldState, card: Card): boolean => {
    const need = place(s, card) || 13;
    return RED[card] ? s.home[0]! >= need && s.home[3]! >= need : s.home[1]! >= need && s.home[2]! >= need;
  };
  const total = (s: CanfieldState): number => s.home[0]! + s.home[1]! + s.home[2]! + s.home[3]!;
  const reserveTop = (s: CanfieldState): Card => (s.reserveLen > 0 ? s.reserve[s.reserveLen - 1]! : NO_CARD);

  /**
   * The first column `card` can land on that isn't empty, or -1. Not `own`, the one it's in: ranks go round,
   * so the top of a column of 13 or more can hold cards from lower in it.
   */
  function room(s: CanfieldState, card: Card, own = -1): number {
    for (let c = 0; c < COLS; c++) if (c !== own && s.cols.len[c]! > 0 && fits(card, s.cols.top(c))) return c;
    return -1;
  }

  /** Talon positions that can be drawn to, into reachP: on from here, then from the start. Returns how many. */
  function reach(s: CanfieldState): number {
    const n = s.talonLen;
    let k = 0;
    const add = (p: number) => {
      if (p > 0 && !reachP.subarray(0, k).includes(p)) reachP[k++] = p;
    };
    add(s.drawn);
    for (let p = s.drawn + DRAW; p < n; p += DRAW) add(p);
    add(n);
    for (let p = DRAW; p < n; p += DRAW) add(p);
    return k;
  }

  /** The move that fills an empty column from the reserve, or -1. */
  function fill(s: CanfieldState): number {
    const c = s.reserveLen > 0 ? s.cols.firstEmpty() : -1;
    return c < 0 ? -1 : mv(RT, 0, c, 0);
  }

  function takeTalon(s: CanfieldState, p: number): Card {
    const c = s.talon[p - 1]!;
    s.talon.copyWithin(p - 1, p, s.talonLen);
    s.talonLen--;
    s.drawn = p - 1;
    return c;
  }

  function putTalon(s: CanfieldState, p: number, c: Card, drawn: number): void {
    s.talon.copyWithin(p, p - 1, s.talonLen);
    s.talon[p - 1] = c;
    s.talonLen++;
    s.drawn = drawn;
  }

  const game: Game<CanfieldState, CanfieldGroup> = {
    id: 'canfield',
    groups: ['tableau', 'reserve', 'stock', 'waste', 'foundation'],
    stock: { to: 'waste', count: DRAW },
    maxMoves: MAX_MOVES,
    maxStates: 22_000,
    grading: { by: 'search', cuts: [300, 625] },
    whole: () => game,
    search: inWasm(canfieldWasm(SCORE, WEIGHTS), BitSearch),
    bits: canfieldBits(MAX_MOVES, SCORE),

    /** Thirteen to the reserve, the last face up; one to its foundation; one to each column; the rest is the stock. */
    ...dealing(pack(), (d) => {
      const reserve = [...d.take(12, false), d.next(true)];
      const first = d.next(true);
      const foundation = empty(4);
      foundation['SHDC'.indexOf(first.slice(-1))]!.push(first);
      const tableau = Array.from({ length: COLS }, () => [d.next(true)]);
      return { tableau, reserve: [reserve], stock: [d.rest(false)], waste: empty(1), foundation };
    }),

    load(layout: CanfieldLayout): CanfieldState {
      checkGroups(layout, game.groups);
      const tableau = readGroup(layout, 'tableau', COLS);
      const reserve = readGroup(layout, 'reserve', 1)[0]!.cards;
      const stock = readGroup(layout, 'stock', 1)[0]!.cards;
      const waste = readGroup(layout, 'waste', 1)[0]!.cards;
      const foundation = readGroup(layout, 'foundation', 4);
      checkPack([...tableau, ...['reserve', 'stock', 'waste'].map((g) => readGroup(layout, g as CanfieldGroup, 1)[0]!), ...foundation], 1);
      const first = foundation.find((f) => f.cards.length > 0);
      if (!first) throw new Error('boring-dealer: canfield needs a card on a foundation, to say where they start');
      if (reserve.length > 13) throw new Error('boring-dealer: the reserve holds at most 13 cards');
      const s: CanfieldState = {
        base: RANK[first.cards[0]!]!,
        cols: new Columns(COLS),
        home: new Uint8Array(4),
        reserve: new Uint8Array(13),
        reserveLen: reserve.length,
        talon: new Uint8Array(TALON_MAX),
        talonLen: stock.length + waste.length,
        drawn: waste.length,
      };
      foundation.forEach((f, suit) => {
        for (const c of f.cards) {
          if (SUIT[c] !== suit || !goesHome(s, c)) throw new Error(`boring-dealer: foundation ${suit} out of order`);
          s.home[suit]!++;
        }
      });
      s.cols.load(tableau, false);
      for (let c = 0; c < COLS; c++) {
        for (let i = 1; i < s.cols.len[c]!; i++) if (!fits(s.cols.at(c, i), s.cols.at(c, i - 1))) throw new Error('boring-dealer: a column must be a run');
      }
      s.reserve.set(reserve);
      s.talon.set([...waste, ...stock.slice().reverse()]);
      return s;
    },

    moves(s, out, at) {
      const { cols } = s;
      const must = fill(s);
      if (must >= 0) {
        out[at] = must;
        return 1;
      }
      const top = reserveTop(s);
      if (top !== NO_CARD && goesHome(s, top)) list.add(mv(RF, 0, 0, 0), 0);
      for (let c = 0; c < COLS; c++) if (cols.len[c]! > 0 && goesHome(s, cols.top(c))) list.add(mv(TF, c, 0, 0), 1);
      // A covered card goes home once what lies on it moves to its twin.
      for (let a = 0; a < COLS; a++) {
        for (let i = 0; i < cols.len[a]! - 1; i++) {
          if (!goesHome(s, cols.at(a, i))) continue;
          const b = room(s, cols.at(a, i + 1), a);
          const to = b >= 0 ? b : cols.firstEmpty();
          if (to >= 0) list.add(mv(TH, a, to, cols.len[a]! - 1 - i), 2);
        }
      }
      const k = reach(s);
      for (let i = 0; i < k; i++) if (goesHome(s, s.talon[reachP[i]! - 1]!)) list.add(mv(PF, reachP[i]!, 0, 0), 10);
      const free = cols.firstEmpty(); // only once the reserve is gone
      if (top !== NO_CARD) {
        const b = room(s, top);
        if (b >= 0) list.add(mv(RT, 0, b, 0), 20);
      }
      for (let a = 0; a < COLS; a++) {
        const n = cols.len[a]!;
        if (n === 0) continue;
        const b = room(s, cols.at(a, 0), a);
        if (b >= 0) list.add(mv(TT, a, b, n), 30);
      }
      for (let i = 0; i < k; i++) {
        const c = s.talon[reachP[i]! - 1]!;
        const b = room(s, c);
        if (b >= 0) list.add(mv(PT, reachP[i]!, b, 0), 40);
        if (free >= 0) list.add(mv(PT, reachP[i]!, free, 0), 50);
      }
      return list.writeTo(out, at);
    },

    play(s, m) {
      const { cols } = s;
      const goHome = (c: Card) => (s.home[SUIT[c]!]!++, c << 22);
      switch (KIND(m)) {
        case TF:
          return m | goHome(cols.pop(FROM(m)));
        case RF:
          return m | goHome(s.reserve[--s.reserveLen]!);
        case PF: {
          const { drawn } = s;
          return m | (drawn << 16) | goHome(takeTalon(s, FROM(m)));
        }
        case TT:
          cols.move(FROM(m), TO(m), COUNT(m));
          return m;
        case RT:
          cols.push(TO(m), s.reserve[--s.reserveLen]!);
          return m;
        case PT: {
          const { drawn } = s;
          cols.push(TO(m), takeTalon(s, FROM(m)));
          return m | (drawn << 16);
        }
        default: // TH
          cols.move(FROM(m), TO(m), COUNT(m));
          return m | goHome(cols.pop(FROM(m)));
      }
    },

    undo(s, t) {
      const { cols } = s;
      const comeBack = (c: Card) => (s.home[SUIT[c]!]!--, c);
      switch (KIND(t)) {
        case TF:
          cols.push(FROM(t), comeBack(CARD(t)));
          break;
        case RF:
          comeBack(CARD(t));
          s.reserveLen++;
          break;
        case PF:
          putTalon(s, FROM(t), comeBack(CARD(t)), DRAWN(t));
          break;
        case TT:
          cols.move(TO(t), FROM(t), COUNT(t));
          break;
        case RT:
          cols.pop(TO(t));
          s.reserveLen++;
          break;
        case PT:
          putTalon(s, FROM(t), cols.pop(TO(t)), DRAWN(t));
          break;
        default: // TH
          cols.push(FROM(t), comeBack(CARD(t)));
          cols.move(TO(t), FROM(t), COUNT(t));
      }
    },

    forced(s) {
      const must = fill(s);
      if (must >= 0) return must;
      const top = reserveTop(s);
      if (top !== NO_CARD && goesHome(s, top) && bare(s, top)) return mv(RF, 0, 0, 0);
      for (let c = 0; c < COLS; c++) {
        const t = s.cols.top(c);
        if (t !== NO_CARD && goesHome(s, t) && bare(s, t)) return mv(TF, c, 0, 0);
      }
      return -1;
    },

    won: (s) => total(s) === 52,
    dead: isStuck,
    blurs: ({ cols }) => cols.len.some((n) => n >= ROUND),
    deadLate: true,

    weights: WEIGHTS,
    score(s) {
      let sum = SCORE.home * (52 - total(s)) + SCORE.reserve * s.reserveLen + SCORE.talon * s.talonLen;
      for (let i = 0; i < s.talonLen; i++) if (goesHome(s, s.talon[i]!)) sum += SCORE.next;
      for (let i = 0; i < s.reserveLen; i++) if (goesHome(s, s.reserve[i]!)) sum += SCORE.under * (s.reserveLen - 1 - i);
      if (s.reserveLen > 1) {
        const [second, first] = s.reserve.subarray(s.reserveLen - 2, s.reserveLen);
        const lands = fits(second!, first!) || s.cols.len.some((n, c) => n > 0 && fits(second!, s.cols.at(c, n - 1)));
        if (lands || goesHome(s, second!)) sum -= SCORE.second;
      }
      return sum;
    },

    mood: ({ home }, likes) => -home.reduce((sum, n, suit) => sum + n * likes[suit]!, 0),

    hash(s, out) {
      const feet = Array.from({ length: COLS }, (_, c) => (s.cols.len[c]! > 0 ? s.cols.at(c, 0) : NO_CARD)).sort((a, b) => a - b);
      // Every third card and the last can be had from anywhere: standing there is standing at the start.
      const start = s.drawn % DRAW === 0 || s.drawn === s.talonLen;
      hasher.begin(4).addRange(feet, 0, COLS).addRange(s.home, 0, 4).add(s.reserveLen).add(start ? 0 : s.drawn).addRange(s.talon, 0, s.talonLen).end(out);
    },

    steps(s, m, out) {
      const foundation = (c: Card) => pile('foundation', SUIT[c]!);
      const column = (c: number) => pile('tableau', c);
      const fromTalon = (p: number, to: PileRef) => {
        for (let drawn = s.drawn; drawn !== p; ) {
          const over = drawn === s.talonLen;
          out.push({ type: over ? 'redeal' : 'deal' });
          drawn = over ? 0 : Math.min(drawn + DRAW, s.talonLen);
        }
        out.push(moveStep(pile('waste'), to));
      };
      switch (KIND(m)) {
        case TF:
          out.push(moveStep(column(FROM(m)), foundation(s.cols.top(FROM(m)))));
          break;
        case RF:
          out.push(moveStep(pile('reserve'), foundation(reserveTop(s))));
          break;
        case PF:
          fromTalon(FROM(m), foundation(s.talon[FROM(m) - 1]!));
          break;
        case TT:
          out.push(moveStep(column(FROM(m)), column(TO(m)), COUNT(m)));
          break;
        case RT:
          out.push(moveStep(pile('reserve'), column(TO(m))));
          break;
        case PT:
          fromTalon(FROM(m), column(TO(m)));
          break;
        default: // TH
          out.push(moveStep(column(FROM(m)), column(TO(m)), COUNT(m)), moveStep(column(FROM(m)), foundation(s.cols.at(FROM(m), s.cols.len[FROM(m)]! - COUNT(m) - 1))));
      }
    },

    dump(s) {
      const names = (cards: Uint8Array) => Array.from(cards, (c) => formatCard(c)).join(' ');
      return `${s.cols.dump()}\nreserve: ${names(s.reserve.subarray(0, s.reserveLen))}\nwaste: ${names(s.talon.subarray(0, s.drawn))}\nstock: ${names(s.talon.subarray(s.drawn, s.talonLen))}\nfound: ${Array.from(s.home).join(' ')} from ${s.base}`;
    },
  };
  return game;
}
