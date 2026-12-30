// Klondike: seven columns, the top card of each face up; build down in
// alternating colours, any face-up run moves together, only a King fills an
// empty column; foundations by suit from the Ace. Stock cards are dealt
// `draw` at a time to the waste, and an empty stock recycles the waste with
// no limit on passes. A face-down card turns over when the card on it leaves.
//
// Layout: tableau (7, face-down cards below the face-up run), stock (1, its
// top is the LAST card), waste (1, top last), foundation (4, SUITS order).
// The search sees every face-down card: "solved" means a win exists.
//
// The talon. Stock and waste are one list in draw order, `tal`, and `w` is
// how many have been drawn (the waste top is tal[w - 1]). Drawing is never a
// move of its own: a talon move is "draw until the card at waste position p
// is on top, then play it", which is all a line ever needs, and the move
// expands to the right run of `deal` and `redeal` steps. With draw 3 the
// positions one can reach are w + 3k, the end, and (after a recycle) 3k;
// with draw 1 every card is reachable at any time, so the talon is a set.
//
// Reverse recycling (`reverse`): the waste goes back as it lies, so each pass
// runs backwards. A talon move then carries `r`, how many recycles come
// first: odd r plays from the reversed list (positions count in that order),
// and the list stays reversed afterwards. Only r 0, 1 and 2 are ever
// generated: a later pass repeats an earlier one.
//
// Rules the app allows and talon uses: a part of a face-up run moves, and a
// foundation card comes back to a column (only rank 3 or higher: an Ace or 2
// back on the tableau never helps). Redeals are unlimited as in the app, so
// there is no `redeals` option.
//
// Search: in a beam one position wide, by a score: straight down, always the
// best looking move. When that fails it goes again, with the scores shaken a
// little, and only after twenty goes two wide. The move order breaks ties: foundation, talon to foundation, runs that turn a card over
// (columns with more face-down first), talon to column, then the rest.
//
// Safe autoplay (forced): a column top goes home when no card could ever want
// it on the tableau again (the app's rule). With draw 1, safe talon cards too.
// With draw 3 a talon card leaving shifts the draw grid, so it stays a move.
//
// A position with a face-down card that can never be turned up is dropped
// (isStuck).
//
// Nothing that matters is left out, so an exhausted search is a proof. What is
// skipped, and why that is safe:
//
// - Twins. Two face-up cards of one rank and colour hold the same cards, so
//   trading what lies on them changes nothing: any line from one position works
//   from the other, with at most a swap added before one of the two goes home.
//   So all that counts is what is home, how much of each dealt column is
//   untouched, and the talon: the key is just that, and a card lands on the
//   first column that fits. A part of a run then moves only to its twin's
//   other half, to let the card under it go home, and TH does both at once.
// - Kings at the foot of a column play the same whichever column it is.
// - Draw 3: every third card and the last can be had from anywhere, so standing
//   at one of them is standing at the start (and, reversed, facing either way).
// - Safe autoplay. When a card goes home by the rule below, so could every card
//   that could ever lie on it, and on those, down to the aces: a line that used
//   any of them on the table works without them. (An Ace that a line puts on a
//   Two goes home instead.) For the same reason aces and twos never come back.
// - Waiting. Three moves only make room: a card back from the foundation, a
//   talon card to the table in draw 1 (it can be had at any time), and a whole
//   column onto another, leaving it empty. Until its room is used, a line
//   works as well without the move, so it can wait until then. If the card goes
//   home first, or moves again, the line was longer than it had to be. The room
//   is used by a card landing there (or on an empty column a King), or by the
//   next lower card of the suit coming back. So such a move is only
//   made when a chain of them could end in a move that is not one of the three,
//   which weigh() works out, taking every chain it can't rule out. The first of
//   a chain is not needed while its twin is bare: what would land on it can land
//   there, and a column is not emptied while another is empty.

import { klondikeBits } from './bits.ts';
import { BitSearch } from '../../search/bit-search.ts';
import { hopeless } from '../../search/pairs.ts';
import { inWasm } from '../../search/wasm.ts';
import { klondikeWasm } from './wasm.ts';
import { NO_CARD, RANK, RED, SUIT, formatCard, type Card } from '../../cards/cards.ts';
import { dealing, empty, pack } from '../../cards/deck.ts';
import { checkGroups, checkPack, readGroup, type Layout } from '../../cards/layout.ts';
import { moveStep, pile, type PileRef } from '../../cards/step.ts';
import type { Game, Weights } from '../../game.ts';
import { fitsAlternate } from '../../math/build.ts';
import { Columns } from '../../math/columns.ts';
import { Hasher, addInto, fmix, type Hash64 } from '../../math/hash.ts';
import { SuitFoundations } from '../../math/home.ts';
import { MoveList } from '../../math/order.ts';

export interface KlondikeOptions {
  /** Cards dealt from the stock at a time. Default 3. */
  draw?: 1 | 3;
  /** Recycle the waste as it lies, so each pass runs backwards. Default false. */
  reverse?: boolean;
}

export type KlondikeGroup = 'tableau' | 'stock' | 'waste' | 'foundation';
export type KlondikeLayout = Layout<KlondikeGroup>;

export interface KlondikeState {
  cols: Columns;
  home: SuitFoundations;
  talon: Uint8Array; // stock + waste in current draw order, [0, talonLen)
  talonLen: number;
  drawn: number; // cards drawn so far: the waste is talon[0..drawn)
  setLo: number; // the talon as a set: sums of per-card keys
  setHi: number;
}

const TALON_MAX = 24;

// Move: kind | from << 3 | to << 8 | count << 11 | recycles << 15.
//   TF  column `from`'s top to its foundation
//   PF  talon position `from` (1-based, after `recycles`) to its foundation
//   TT  the top `count` cards of column `from` onto column `to`
//   PT  talon position `from` onto column `to`
//   FT  suit `from`'s foundation top onto column `to`
//   TH  the top `count` cards of `from` onto `to`, and the card they lay on goes home
// Undo token: the move, plus the cards drawn before (<< 17), the card that
// left the talon or went home (<< 22) and whether a column turned a card
// over (<< 28).
const TF = 0;
const PF = 1;
const TT = 2;
const PT = 3;
const FT = 4;
const TH = 5;
const mv = (kind: number, from: number, to: number, count: number, recycles: number) =>
  kind | (from << 3) | (to << 8) | (count << 11) | (recycles << 15);
const KIND = (m: number) => m & 7;
const FROM = (m: number) => (m >>> 3) & 31;
const TO = (m: number) => (m >>> 8) & 7;
const COUNT = (m: number) => (m >>> 11) & 15;
const RECYCLES = (m: number) => (m >>> 15) & 3;
const DRAWN = (t: number) => (t >>> 17) & 31;
const CARD = (t: number) => (t >>> 22) & 63;
const FLIPPED = (t: number) => (t >>> 28) & 1;

/** The other suit of the same colour. */
const TWIN = [3, 2, 1, 0];

/** What a position costs: the sum of these. Lower is nearer to a win. */
export interface KlondikeScore {
  /** A card not home. */
  home: number;
  /** A face-down card. */
  down: number;
  /** Each face-down card under it. */
  under: number;
  /** A card in the talon. */
  talon: number;
  /** The next card of a suit, left in the talon. */
  next: number;
}

// Found by a machine: it changed a few at a time, played 4,000 draw 3 deals with them, and kept what
// took the least searching per win. Draw 1 and the reverse redeal do as well by these as by their own.
const SCORE: KlondikeScore = { home: 17, down: 30, under: 7, talon: 5, next: 17 };
const WEIGHTS: Weights = { score: 1, depth: 0, beam: 1, tries: 20, shake: 50, doubt: 2_000, worn: 250, mood: 60, back: 50 };
// When it stops to see if it's lost. A lost draw 1 deal has the fewest positions, so trying them all pays best there. With
// the reverse redeal it hardly ever gets to the end.
const GLOOMS = {
  1: [{ at: 4_000, score: 1_050, most: 14_000 }, { at: 8_000, score: 950, most: 12_000 }],
  3: [{ at: 4_000, score: 1_200, most: 12_000 }],
};

// Per-card keys for the talon as a set.
const SET_LO = Uint32Array.from({ length: 52 }, (_, c) => fmix(c + 0x5a17));
const SET_HI = Uint32Array.from({ length: 52 }, (_, c) => fmix(c ^ 0x7c3b9d11));

const MAX_MOVES = 1024;

// How a card in play could land on another.
const FREELY = 1; // whenever there is room
const FOR_A_KING = 2; // it leaves an empty column, so only when a King wants one
const TO_HOLD = 3; // it can stay in the talon until something lands on it

const HIDDEN = 0; // face down, or not to be reached in the talon
const TABLE = 1; // face up in a column
const HAND = 2; // in the talon, or home

/**
 * Can some face-down card never be turned up, whatever else happens? Then the
 * deal is lost. This plays on in a kinder world, where nothing gained is ever
 * lost: a card once on the table can always be built on, a column once empty
 * stays empty, and the talon is all at hand. (`thirds`: every third card of it, drawing three; see
 * below.) What stays face down there stays
 * so in any real game. Three things hold there too:
 *
 * - A card on another keeps it down, until it can go home itself or hop to
 *   the twin of the card it is on (the same rank and colour).
 * - It keeps its own twin off that card as well, for just as long.
 * - A card goes home after all the lower ones of its suit.
 *
 * Drawing three, the talon's third card can be reached, the sixth and so on, those the draws from here
 * will show, and the last. A card's place counts from the start, so the ones after it can only be
 * reached by first taking one or two cards before them: enough to bring them to a third place. Or by
 * taking the very next card, which lay on top of them.
 */
function isStuck(s: KlondikeState, thirds: boolean): boolean {
  const { cols, home, talon, talonLen } = s;
  const under = Uint8Array.from(cols.down); // still face down, by column
  if (under.every((n) => n === 0)) return false;
  const where = new Uint8Array(52);
  const on = new Uint8Array(52).fill(NO_CARD); // the face-up card it lies on now
  const holds = new Uint8Array(52).fill(NO_CARD); // and the other way round
  if (!thirds) for (let i = 0; i < talonLen; i++) where[talon[i]!] = HAND;
  let empty = false;
  for (let c = 0; c < 7; c++) {
    if (cols.len[c] === 0) empty = true;
    for (let i = under[c]!; i < cols.len[c]!; i++) {
      const x = cols.at(c, i);
      where[x] = TABLE;
      if (i === under[c]!) continue;
      on[x] = cols.at(c, i - 1);
      holds[on[x]!] = x;
    }
  }
  for (let suit = 0; suit < 4; suit++) for (let i = 0; i < home.count[suit]!; i++) where[suit * 13 + i] = HAND;
  const goes = new Uint8Array(52); // could go home
  const twin = (c: Card): Card => TWIN[SUIT[c]!]! * 13 + RANK[c]! - 1;
  const stays = (c: Card): boolean => on[c] !== NO_CARD && !goes[c];
  const pinned = (c: Card): boolean => holds[c] !== NO_CARD && stays(holds[c]!) && where[twin(c)] !== TABLE;
  const lands = (c: Card): boolean => {
    if (RANK[c] === 13) return empty;
    const other = RED[c] ? 0 : 13;
    const up = where[other + RANK[c]!] === TABLE ? 1 : 0;
    const upToo = where[(other ? 26 : 39) + RANK[c]!] === TABLE ? 1 : 0;
    return up + upToo === 2 || (up + upToo === 1 && !stays(twin(c)));
  };

  const taken = (i: number): number => (i < talonLen && (goes[talon[i]!] || where[talon[i]!] === TABLE) ? 1 : 0);
  const reached = (i: number): boolean => {
    if (i % 3 === 2 || i === talonLen - 1 || taken(i + 1)) return true;
    if (s.drawn > 0 && i >= s.drawn - 1 && (i - s.drawn + 1) % 3 === 0) return true;
    let before = 0;
    for (let j = 0; j < i; j++) before += taken(j);
    return before > i % 3;
  };

  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < talonLen; i++) {
      if (where[talon[i]!] !== HIDDEN || !reached(i)) continue;
      where[talon[i]!] = HAND;
      changed = true;
    }
    for (let suit = 0; suit < 4; suit++) {
      for (let c = suit * 13; c < suit * 13 + 13 && where[c] !== HIDDEN && !pinned(c); c++) {
        if (goes[c]) continue;
        goes[c] = 1;
        changed = true;
      }
    }
    for (let c = 0; c < 52; c++) {
      if (where[c] !== HAND || !lands(c)) continue;
      where[c] = TABLE;
      changed = true;
    }
    for (let c = 0; c < 7; c++) {
      while (under[c]! > 0) {
        const foot = cols.at(c, under[c]!);
        if (!goes[foot] && !lands(foot)) break;
        where[cols.at(c, --under[c]!)] = TABLE;
        changed = true;
      }
      if (!empty && under[c] === 0 && cols.len[c]! > 0 && (goes[cols.at(c, 0)] || lands(cols.at(c, 0)))) empty = changed = true;
    }
  }
  return under.some((n) => n > 0) || talon.subarray(0, talonLen).some((c) => where[c] === HIDDEN);
}

export function klondike(options: KlondikeOptions = {}): Game<KlondikeState, KlondikeGroup> {
  const DRAW = options.draw ?? 3;
  const REVERSE = options.reverse === true;
  const weights: Weights = REVERSE ? WEIGHTS : { ...WEIGHTS, glooms: GLOOMS[DRAW] };
  if (DRAW !== 1 && DRAW !== 3) throw new Error('boring-dealer: klondike draws 1 or 3');

  const hasher = new Hasher();
  const acc: Hash64 = { lo: 0, hi: 1 };
  const part: Hash64 = { lo: 0, hi: 1 };
  const list = new MoveList(MAX_MOVES);
  // Reachable talon positions and their recycle counts, per call to moves().
  const reachP = new Int32Array(64);
  const reachR = new Int32Array(64);
  const seenP = new Uint8Array(2 * 32);
  const topOf = new Int32Array(7);
  // Per call to moves(): how each card in play could land, and what that is worth.
  const lands = new Uint8Array(52);
  const useful = new Uint8Array(52); // landing it leads somewhere
  const holds = new Uint8Array(52); // a useful card could land on it
  const back = new Uint8Array(52); // worth taking back from the foundation

  /** Card at 1-based position p of the talon after r recycles. */
  const talonCard = (s: KlondikeState, p: number, r: number) => (r & 1 ? s.talon[s.talonLen - p]! : s.talon[p - 1]!);

  /** Fills reachP/reachR with the positions a talon move can start from. Returns the count. */
  function reach(s: KlondikeState): number {
    const n = s.talonLen;
    if (n === 0) return 0;
    let k = 0;
    seenP.fill(0);
    const add = (p: number, r: number) => {
      if (p > 0 && !seenP[(r & 1) * 32 + p]) {
        seenP[(r & 1) * 32 + p] = 1;
        reachP[k] = p;
        reachR[k++] = r;
      }
    };
    add(s.drawn, 0);
    for (let p = s.drawn + DRAW; p < n; p += DRAW) add(p, 0);
    add(n, 0);
    if (REVERSE) {
      for (let r = 1; r <= 2; r++) {
        for (let p = DRAW; p < n; p += DRAW) add(p, r);
        add(n, r);
      }
    } else {
      for (let p = DRAW; p < n; p += DRAW) add(p, 0);
    }
    return k;
  }

  /** Reverses talon[0..n) in place: an odd number of reverse recycles. */
  function reverseTalon(talon: Uint8Array, n: number): void {
    for (let i = 0, j = n - 1; i < j; i++, j--) {
      const x = talon[i]!;
      talon[i] = talon[j]!;
      talon[j] = x;
    }
  }

  function takeTalon(s: KlondikeState, p: number, r: number): Card {
    const talon = s.talon;
    if (r & 1) reverseTalon(talon, s.talonLen);
    const c = talon[p - 1]!;
    talon.copyWithin(p - 1, p, s.talonLen);
    s.talonLen--;
    s.drawn = p - 1;
    s.setLo = (s.setLo - SET_LO[c]!) >>> 0;
    s.setHi = (s.setHi - SET_HI[c]!) >>> 0;
    return c;
  }

  function putTalon(s: KlondikeState, p: number, r: number, c: Card, drawn: number): void {
    const talon = s.talon;
    talon.copyWithin(p, p - 1, s.talonLen);
    talon[p - 1] = c;
    s.talonLen++;
    s.drawn = drawn;
    s.setLo = (s.setLo + SET_LO[c]!) >>> 0;
    s.setHi = (s.setHi + SET_HI[c]!) >>> 0;
    if (r & 1) reverseTalon(talon, s.talonLen);
  }

  /** The first column `c` can land on, or -1. */
  function room(s: KlondikeState, c: Card): number {
    if (RANK[c] === 13) return s.cols.firstEmpty();
    for (let b = 0; b < 7; b++) if (topOf[b] !== NO_CARD && fitsAlternate(c, topOf[b]!)) return b;
    return -1;
  }

  /** Which waiting moves could lead somewhere (see the header). Fills useful, holds and back from `lands`, low cards first. `king`: some King wants an empty column. Returns whether one does. */
  function weigh(s: KlondikeState, king: boolean): boolean {
    const { count } = s.home;
    for (let r = 2; r <= 13; r++) {
      for (let su = 0; su < 4; su++) {
        const c = su * 13 + r - 1;
        const other = su === 1 || su === 2 ? 0 : 13; // the suits that land on it: spades and clubs, or hearts and diamonds
        holds[c] = r > 2 ? useful[other + r - 2]! | useful[(other ? 26 : 39) + r - 2]! : 0;
        back[c] = r > 2 ? holds[c]! | back[c - 1]! : 0;
        const how = lands[c];
        useful[c] = count[su]! >= r ? back[c]! : how === FREELY || (how === FOR_A_KING && king) ? 1 : how === TO_HOLD ? holds[c]! : 0;
      }
    }
    return (useful[12]! | useful[25]! | useful[38]! | useful[51]!) === 1;
  }

  const game: Game<KlondikeState, KlondikeGroup> = {
    id: `klondike-draw${DRAW}${REVERSE ? '-reverse' : ''}`,
    groups: ['tableau', 'stock', 'waste', 'foundation'],
    stock: { to: 'waste', count: DRAW, reverse: REVERSE },
    maxMoves: MAX_MOVES,
    maxStates: 20_000,
    grading: { by: 'player', cuts: DRAW === 1 ? [0.175, 0.6] : options.reverse ? [0.45, 0.825] : [0.825, 0.975] },
    whole: () => game,
    search: inWasm(klondikeWasm(DRAW, REVERSE, SCORE, weights), BitSearch),
    bits: klondikeBits(DRAW, REVERSE, MAX_MOVES, SCORE),

    /** Row by row: column j takes a card from every row i <= j, the row's first face up; the rest is the stock. */
    ...dealing(pack(), (d) => {
      const tableau = empty(7);
      for (let i = 0; i < 7; i++) for (let j = i; j < 7; j++) tableau[j]!.push(d.next(j === i));
      return { tableau, stock: [d.rest(false)], waste: empty(1), foundation: empty(4) };
    }),

    load(layout: KlondikeLayout): KlondikeState {
      checkGroups(layout, game.groups);
      const tableau = readGroup(layout, 'tableau', 7);
      const stock = readGroup(layout, 'stock', 1)[0]!;
      const waste = readGroup(layout, 'waste', 1)[0]!;
      const foundation = readGroup(layout, 'foundation', 4);
      checkPack([...tableau, stock, waste, ...foundation], 1);
      const s: KlondikeState = {
        cols: new Columns(7),
        home: new SuitFoundations(),
        talon: new Uint8Array(TALON_MAX),
        talonLen: 0,
        drawn: 0,
        setLo: 0,
        setHi: 0,
      };
      s.cols.load(tableau, true);
      for (let c = 0; c < 7; c++) {
        for (let i = s.cols.down[c]! + 1; i < s.cols.len[c]!; i++) {
          if (!fitsAlternate(s.cols.at(c, i), s.cols.at(c, i - 1))) throw new Error('boring-dealer: the face-up cards of a column must be a run');
        }
      }
      s.home.load(foundation);
      // Draw order: the waste from its bottom, then the stock from its top.
      const list = [...waste.cards, ...stock.cards.slice().reverse()];
      if (list.length > TALON_MAX) throw new Error('boring-dealer: too many stock cards');
      list.forEach((c, i) => {
        s.talon[i] = c;
        s.setLo = (s.setLo + SET_LO[c]!) >>> 0;
        s.setHi = (s.setHi + SET_HI[c]!) >>> 0;
      });
      s.talonLen = list.length;
      s.drawn = waste.cards.length;
      return s;
    },

    /** Nothing left out but what the header shows can wait or never matters. */
    moves(s, out, at) {
      const { cols, home } = s;
      lands.fill(0);
      for (let c = 0; c < 7; c++) {
        const t = (topOf[c] = cols.top(c));
        if (t !== NO_CARD && home.fits(t)) list.add(mv(TF, c, 0, 0, 0), 0);
      }
      // A covered card goes home once what lies on it moves to its twin.
      for (let su = 0; su < 4; su++) {
        for (let a = 0; home.count[su]! < 13 && a < 7; a++) {
          for (let i = cols.down[a]!; i < cols.len[a]! - 1; i++) {
            if (cols.at(a, i) !== su * 13 + home.count[su]!) continue;
            const head = cols.at(a, i + 1);
            lands[head] = FREELY;
            const b = room(s, head);
            if (b >= 0) list.add(mv(TH, a, b, cols.len[a]! - 1 - i, 0), 1);
          }
        }
      }
      const k = reach(s);
      for (let i = 0; i < k; i++) {
        const c = talonCard(s, reachP[i]!, reachR[i]!);
        lands[c] = DRAW === 1 ? TO_HOLD : FREELY;
        if (home.fits(c)) list.add(mv(PF, reachP[i]!, 0, 0, reachR[i]!), 10);
      }
      for (let a = 0; a < 7; a++) {
        const down = cols.down[a]!;
        if (cols.len[a] === 0) continue;
        const foot = cols.at(a, down);
        if (down === 0) {
          if (RANK[foot] !== 13) lands[foot] = FOR_A_KING;
          continue;
        }
        lands[foot] = FREELY;
        const b = room(s, foot);
        if (b >= 0) list.add(mv(TT, a, b, cols.len[a]! - down, 0), 20 - down);
      }
      const king = weigh(s, false) && weigh(s, true);

      /** Something would land on `c`, and couldn't do so already on its twin. */
      const needed = (c: Card) => holds[c] === 1 && !topOf.includes(TWIN[SUIT[c]!]! * 13 + RANK[c]! - 1);
      for (let i = 0; i < k; i++) {
        const c = talonCard(s, reachP[i]!, reachR[i]!);
        const b = DRAW === 3 || needed(c) ? room(s, c) : -1;
        if (b >= 0) list.add(mv(PT, reachP[i]!, b, 0, reachR[i]!), RANK[c] === 13 ? 40 : 30);
      }
      if (king && cols.firstEmpty() < 0) {
        for (let a = 0; a < 7; a++) {
          const foot = cols.at(a, 0);
          if (lands[foot] !== FOR_A_KING || cols.down[a] !== 0) continue;
          const b = room(s, foot);
          if (b >= 0) list.add(mv(TT, a, b, cols.len[a]!, 0), 55);
        }
      }
      for (let su = 0; su < 4; su++) {
        if (home.count[su]! < 3) continue;
        const c = home.top(su);
        const b = back[c - 1] || needed(c) ? room(s, c) : -1;
        if (b >= 0) list.add(mv(FT, su, b, 0, 0), 80);
      }
      return list.writeTo(out, at);
    },

    play(s, m) {
      const { cols, home } = s;
      switch (KIND(m)) {
        case TF: {
          const c = cols.pop(FROM(m));
          const flipped = cols.reveal(FROM(m));
          home.put(c);
          return m | (c << 22) | (flipped << 28);
        }
        case PF: {
          const drawn = s.drawn;
          const c = takeTalon(s, FROM(m), RECYCLES(m));
          home.put(c);
          return m | (drawn << 17) | (c << 22);
        }
        case TT:
          cols.move(FROM(m), TO(m), COUNT(m));
          return m | (cols.reveal(FROM(m)) << 28);
        case TH: {
          cols.move(FROM(m), TO(m), COUNT(m));
          const c = cols.pop(FROM(m));
          home.put(c);
          return m | (c << 22) | (cols.reveal(FROM(m)) << 28);
        }
        case PT: {
          const drawn = s.drawn;
          const c = takeTalon(s, FROM(m), RECYCLES(m));
          cols.push(TO(m), c);
          return m | (drawn << 17) | (c << 22);
        }
        default: {
          // FT
          const c = home.top(FROM(m));
          home.take(c);
          cols.push(TO(m), c);
          return m;
        }
      }
    },

    undo(s, t) {
      const { cols, home } = s;
      switch (KIND(t)) {
        case TF:
          if (FLIPPED(t)) cols.hide(FROM(t));
          cols.push(FROM(t), CARD(t));
          home.take(CARD(t));
          break;
        case PF:
          putTalon(s, FROM(t), RECYCLES(t), CARD(t), DRAWN(t));
          home.take(CARD(t));
          break;
        case TT:
          if (FLIPPED(t)) cols.hide(FROM(t));
          cols.move(TO(t), FROM(t), COUNT(t));
          break;
        case TH:
          if (FLIPPED(t)) cols.hide(FROM(t));
          cols.push(FROM(t), CARD(t));
          home.take(CARD(t));
          cols.move(TO(t), FROM(t), COUNT(t));
          break;
        case PT:
          putTalon(s, FROM(t), RECYCLES(t), cols.pop(TO(t)), DRAWN(t));
          break;
        default:
          home.put(cols.pop(TO(t)));
          break;
      }
    },

    forced(s) {
      const { cols, home } = s;
      for (let c = 0; c < 7; c++) {
        const t = cols.top(c);
        if (t !== NO_CARD && home.fits(t) && home.safe(t)) return mv(TF, c, 0, 0, 0);
      }
      if (DRAW === 1 && !REVERSE) {
        for (let i = 0; i < s.talonLen; i++) {
          const c = s.talon[i]!;
          if (home.fits(c) && home.safe(c)) return mv(PF, i + 1, 0, 0, 0);
        }
      }
      return -1;
    },

    won: (s) => s.home.total === 52,

    deadLate: DRAW === 3,
    dead: (s) => isStuck(s, DRAW === 3 && !REVERSE),

    hopeless: ({ cols, talon, talonLen, drawn }) =>
      // Once some are drawn, any card may come up: which do is only known from the start of a pass.
      hopeless({ talon: talon.slice(0, talonLen), thirds: DRAW === 3 && !REVERSE && drawn === 0, cols }),

    weights,
    score({ cols, home, talon, talonLen }) {
      let sum = SCORE.home * (52 - home.total) + SCORE.talon * talonLen;
      for (let c = 0; c < 7; c++) for (let i = 0; i < cols.down[c]!; i++) sum += SCORE.down + SCORE.under * i;
      for (let i = 0; i < talonLen; i++) if (home.fits(talon[i]!)) sum += SCORE.next;
      return sum;
    },

    // A liked suit goes home sooner, a column that isn't gets dug out later.
    mood({ cols, home }, likes) {
      let sum = 0;
      for (let suit = 0; suit < 4; suit++) sum -= likes[suit]! * home.count[suit]!;
      for (let c = 0; c < 7; c++) sum += likes[4 + c]! * cols.down[c]!;
      return sum;
    },

    hash(s, out) {
      const { cols, home } = s;
      acc.lo = 0;
      acc.hi = 0;
      for (let c = 0; c < 7; c++) {
        if (cols.len[c] === 0) continue;
        const dealt = cols.down[c] === 0 && RANK[cols.at(c, 0)] === 13 ? 0 : cols.down[c]! + 1;
        if (dealt > 0) addInto(acc, cols.addCards(hasher.begin(1), c, dealt).end(part));
      }
      // Drawing goes on from here, but every third card and the last can be had
      // from anywhere: standing at one of those is standing at the start.
      const start = DRAW === 1 || s.drawn % 3 === 0 || s.drawn === s.talonLen;
      const extra = start ? 0 : s.drawn * 64 + s.talon[0]! + 1;
      const homes = home.count[0]! | (home.count[1]! << 4) | (home.count[2]! << 8) | (home.count[3]! << 12);
      hasher.begin(3).add(acc.lo).add(acc.hi).add(homes).add(s.setLo).add(s.setHi).add(extra).end(out);
    },

    steps(s, m, out) {
      const foundation = (c: Card) => pile('foundation', SUIT[c]!);
      const fromTalon = (p: number, r: number, to: PileRef) => {
        // Walk the deals and recycles from where the draw stands to position p.
        let drawn = s.drawn;
        let recycles = r;
        while (recycles > 0 || drawn !== p) {
          if (drawn === s.talonLen) {
            out.push({ type: 'redeal' });
            drawn = 0;
            recycles--;
          } else {
            out.push({ type: 'deal' });
            drawn = Math.min(drawn + DRAW, s.talonLen);
          }
        }
        out.push(moveStep(pile('waste'), to));
      };
      switch (KIND(m)) {
        case TF:
          out.push(moveStep(pile('tableau', FROM(m)), foundation(s.cols.top(FROM(m)))));
          break;
        case PF:
          fromTalon(FROM(m), RECYCLES(m), foundation(talonCard(s, FROM(m), RECYCLES(m))));
          break;
        case TT:
          out.push(moveStep(pile('tableau', FROM(m)), pile('tableau', TO(m)), COUNT(m)));
          break;
        case TH: {
          const under = s.cols.at(FROM(m), s.cols.len[FROM(m)]! - COUNT(m) - 1);
          out.push(moveStep(pile('tableau', FROM(m)), pile('tableau', TO(m)), COUNT(m)), moveStep(pile('tableau', FROM(m)), foundation(under)));
          break;
        }
        case PT:
          fromTalon(FROM(m), RECYCLES(m), pile('tableau', TO(m)));
          break;
        default:
          out.push(moveStep(pile('foundation', FROM(m)), pile('tableau', TO(m))));
      }
    },

    dump(s) {
      const t = Array.from(s.talon.subarray(0, s.talonLen), (x) => formatCard(x));
      const waste = t.slice(0, s.drawn).join(' ');
      const stock = t.slice(s.drawn).join(' ');
      return `${s.cols.dump()}\nwaste: ${waste}\nstock: ${stock}\nfound: ${Array.from(s.home.count).join(' ')}`;
    },
  };
  return game;
}
