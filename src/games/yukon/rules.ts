// Yukon: seven columns, some cards face down under the face-up ones. Build
// down by alternating colour. Any face-up card moves together with every card
// above it, in sequence or not; only the grabbed card has to land legally on
// the destination top. Only kings fill empty columns. Foundations by suit from
// the Ace, one card at a time. A face-down card turns over when it is exposed.
// The top card of a foundation may come back to a column.
//
// Layout: tableau (7 piles, face-down cards first, marked with `~` or
// faceUp: false), foundation (4, SUITS order). Left out without `proofs` (a
// subset of the rules, so every solution is still legal): cards back from the
// foundations, and splitting a built sequence unless the card it exposes can go
// home. That prune took 100 deals at 50k states from 76 to 87 solved, but it can cut a
// winning line, so the game declares `complete: false`: an exhausted search
// reports 'gave-up', not 'unsolvable'. Only a deal that is dead() from the
// start is still called that.
//
// With `proofs` every line that could matter is searched, cards back from the
// foundations included. What is skipped, and why nothing is lost by it:
//
// - A king that is the bottom of a column doesn't move to an empty one, and any
//   other king goes to the first: columns are alike.
// - forced(): a card goes home when the other colour is home up to one rank
//   lower and its partner suit up to two (`safe`). Take those cards, those of
//   its own suit below it, and the card itself. Whatever can sit on one of them
//   is one of them too, so in any line they only ever lie on top of columns.
//   Leave their moves out and the rest of the line still works. Without the
//   partner suit this fails: 5H, 4S back onto it, and 3D and its pile onto that.
//   For the same reason a `safe` card never comes back.
// - Splitting a built sequence, X off B onto the twin of B (same rank and
//   colour), when B can't go home. It turns nothing over, so it can wait until
//   something needs it. What a move H onto V can need from splits: V bare, or V
//   out of the pile on H. All targets of splits are bare before the first of
//   them, as a twin with a card of its own on it could only lose that to B,
//   which X is still on. So splits never uncover a target for each other, and
//   only one thing can hold one up: its target is the top of X's own column, and
//   some split above X has to go first. So the first split of a line can be
//   picked to be one that is legal now, with either
//     - the twin of X able to go on B: face up, or on top of its foundation, or
//     - a face-up card under X that fits on the top of X's column.
//   Any others not needed yet can come after: what they need stays as it is.
//   splits() tests for these two.
// - dead() drops a position when, given every chance, some card can't get home.
//   Say a card once uncovered stays uncovered, and a column once emptied stays
//   empty. A card can leave its place if it is face up (or was uncovered) and can go home, or onto a
//   card that is uncovered, is not the one it is on, and is not in the pile
//   on it (unless a card between the two can leave first); a king needs a column
//   that is or can be empty. In a real line, look at the first time each card
//   leaves its place: all it needed had happened before. So if this
//   doesn't bring every card home, nothing does. It takes a while to ask, and
//   most positions are fine, so it is asked late (deadLate in game.ts).

import { yukonBits } from './bits.ts';
import { BitSearch } from '../../search/bit-search.ts';
import { hopeless } from '../../search/pairs.ts';
import { inWasm } from '../../search/wasm.ts';
import { yukonWasm } from './wasm.ts';
import { NO_CARD, RANK, RED, SUIT } from '../../cards/cards.ts';
import { dealing, empty, pack } from '../../cards/deck.ts';
import { checkGroups, checkPack, readGroup, type Layout } from '../../cards/layout.ts';
import { moveStep, pile } from '../../cards/step.ts';
import type { Game, Weights } from '../../game.ts';
import { fitsAlternate } from '../../math/build.ts';
import { Columns } from '../../math/columns.ts';
import { finish, type Hash64 } from '../../math/hash.ts';
import { SuitFoundations } from '../../math/home.ts';
import { MoveList } from '../../math/order.ts';

const COLS = 7;

export type YukonGroup = 'tableau' | 'foundation';
export type YukonLayout = Layout<YukonGroup>;

/** What a position costs: the sum of these. Lower is nearer to a win. */
export interface YukonScore {
  /** A face-down card. */
  down: number;
  /** Each face-down card under it. */
  under: number;
  /** A face-up card on one that it goes on: off. */
  pair: number;
  /** A King at the bottom of a column: off. */
  king: number;
}

// Found by a machine: it changed a few weights at a time, played 1,500 deals with them, and kept what
// took the least searching per win. Cards already home, empty columns and the next cards' whereabouts
// made no difference.
const SCORE: YukonScore = { down: 46, under: 25, pair: 6, king: 13 };
const WEIGHTS: Weights = { score: 1, depth: 0, beam: 1, tries: 30, shake: 50, doubt: 2_000, worn: 300, mood: 120, back: 50 };

export interface YukonState {
  cols: Columns;
  home: SuitFoundations;
}

export interface YukonOptions {
  /** Leave no move out, so a lost deal can be proved lost. Default false. */
  proofs?: boolean;
}

// Move: kind | from << 2 | to << 5 | count << 8. Undo token: the move, plus
// bit 16 when the move turned a card over, plus the card (<< 17) for a move
// to the foundation (undo may only trust the state as play() left it).
const T2F = 0; // column top to its foundation
const T2T = 1; // `count` cards column to column
const F2T = 2; // the top of foundation `from` back to a column
const mv = (kind: number, from: number, to: number, count: number) => kind | (from << 2) | (to << 5) | (count << 8);
const KIND = (m: number) => m & 3;
const FROM = (m: number) => (m >>> 2) & 7;
const TO = (m: number) => (m >>> 5) & 7;
const COUNT = (m: number) => (m >>> 8) & 63;
const FLIPPED = (t: number) => (t >>> 16) & 1;
const CARD = (t: number) => (t >>> 17) & 63;

/** Nothing can still want `card` in a column, even with cards back from the foundations: see the header. */
const safe = (home: SuitFoundations, card: number): boolean => home.bare(card) && home.safe(card);

/** What a card is, for "fits on": rank and colour in one byte. */
const CODE = Uint8Array.from({ length: 52 }, (_, c) => RANK[c]! | (RED[c]! << 4));
/** What a card wants beneath it: rank + 1, other colour, as CODE of the card that fits. */
const WANT = Uint8Array.from({ length: 52 }, (_, c) => (RANK[c]! - 1) | ((RED[c]! ^ 1) << 4));

export function yukon(options: YukonOptions = {}): Game<YukonState, YukonGroup> {
  const PROOFS = options.proofs === true;
  const acc: Hash64 = { lo: 0, hi: 1 };
  const maxMoves = 52 * 7 + 8;
  const list = new MoveList(maxMoves);
  const want = new Uint8Array(COLS);
  // Only for dead(), by card.
  const column = new Uint8Array(52); // NO_CARD when home
  const place = new Uint8Array(52); // from the bottom
  const moved = new Uint8Array(52); // can leave the card it is on, or come back from home
  const homed = new Uint8Array(52); // is home, or can get there

  /** Splitting card `i` of column `a` off the one it is built on could be of use, when that one can't go home: see the header. */
  function splits({ cols, home }: YukonState, a: number, i: number): boolean {
    // Another card may move onto the one that is left...
    const card = cols.at(a, i);
    const suit = 3 - SUIT[card]!;
    const twin = suit * 13 + RANK[card]! - 1;
    if (home.count[suit] === RANK[card]) return true;
    for (let c = 0; c < COLS; c++) for (let j = cols.down[c]!; j < cols.len[c]!; j++) if (cols.at(c, j) === twin) return true;
    // ...or something under the split onto the top of the column.
    const on = WANT[cols.top(a)]!;
    for (let j = cols.down[a]!; j < i; j++) if (CODE[cols.at(a, j)] === on) return true;
    return false;
  }

  /** Some card can never get home, even if a card once uncovered stayed uncovered: see the header. */
  function dead({ cols }: YukonState): boolean {
    column.fill(NO_CARD);
    moved.fill(0);
    let empty = false; // some column can get empty
    for (let c = 0; c < COLS; c++) {
      if (cols.len[c] === 0) empty = true;
      for (let i = 0; i < cols.len[c]!; i++) {
        column[cols.at(c, i)] = c;
        place[cols.at(c, i)] = i;
      }
    }
    for (let card = 0; card < 52; card++) homed[card] = column[card] === NO_CARD ? 1 : 0;

    /** Can be the top of a column. */
    const opens = (card: number): boolean => {
      const c = column[card]!;
      if (c === NO_CARD) return moved[card] === 1;
      return place[card] === cols.len[c]! - 1 || moved[cols.at(c, place[card]! + 1)] === 1;
    };
    /** `card` can move onto `on`, from where it is now. */
    const lands = (card: number, on: number): boolean => {
      if (!opens(on)) return false;
      const c = column[card]!;
      if (c === NO_CARD || column[on] !== c) return true;
      if (place[on]! < place[card]!) return place[on] !== place[card]! - 1; // it is there already
      // `on` would come along, unless something between them can go first.
      for (let i = place[card]! + 1; i <= place[on]!; i++) if (moved[cols.at(c, i)]) return true;
      return false;
    };

    for (let more = true; more; ) {
      more = false;
      for (let card = 0; card < 52; card++) {
        if (homed[card] && moved[card]) continue;
        const c = column[card]!;
        const away = c === NO_CARD;
        if (!homed[card] && opens(card) && (RANK[card] === 1 || homed[card - 1])) {
          homed[card] = 1;
          more = true;
          if (!moved[card]) moved[card] = 1;
        }
        if (moved[card]) continue;
        // Face up, now or later; or on its foundation, with those above it able to leave.
        if (away ? RANK[card]! < 13 && column[card + 1] === NO_CARD && !moved[card + 1] : place[card]! < cols.down[c]! && !opens(card)) continue;
        if (RANK[card] === 13) {
          if (!empty || (!away && place[card] === 0)) continue;
        } else {
          const other = RED[card] ? 0 : 13; // spades and clubs, or hearts and diamonds
          const on = RANK[card]! + other; // the card one rank up, of the first of those suits
          if (!lands(card, on) && !lands(card, RED[card] ? on + 39 : on + 13)) continue;
        }
        moved[card] = 1;
        more = true;
      }
      for (let c = 0; c < COLS; c++) {
        if (!empty && moved[cols.at(c, 0)]) empty = more = true;
      }
    }
    return !(homed[12] && homed[25] && homed[38] && homed[51]);
  }

  const game: Game<YukonState, YukonGroup> = {
    id: PROOFS ? 'yukon-complete' : 'yukon',
    complete: PROOFS, // without: a built sequence splits only to send the card under it home
    groups: ['tableau', 'foundation'],
    maxMoves,
    maxStates: PROOFS ? 10_000 : 12_000,
    grading: { by: 'player', cuts: [0.75, 0.975] },

    /** Column i takes i face-down cards, then five face up (column 0 just one). */
    ...dealing(pack(), (d) => {
      const tableau = Array.from({ length: COLS }, (_, i) => [...d.take(i, false), ...d.take(i === 0 ? 1 : 5, true)]);
      return { tableau, foundation: empty(4) };
    }),

    load(layout: YukonLayout): YukonState {
      checkGroups(layout, game.groups);
      const tableau = readGroup(layout, 'tableau', COLS);
      const foundation = readGroup(layout, 'foundation', 4);
      checkPack([...tableau, ...foundation], 1);
      const s: YukonState = { cols: new Columns(COLS), home: new SuitFoundations() };
      s.cols.load(tableau, true);
      for (let c = 0; c < COLS; c++) {
        if (s.cols.len[c]! > 0 && s.cols.down[c] === s.cols.len[c]) throw new Error('boring-dealer: a column with no face-up card');
      }
      s.home.load(foundation);
      return s;
    },

    moves(s, out, at) {
      const { cols, home } = s;
      const firstEmpty = cols.firstEmpty();
      for (let c = 0; c < COLS; c++) want[c] = cols.len[c] === 0 ? 255 : WANT[cols.top(c)]!;
      for (let a = 0; a < COLS; a++) {
        const len = cols.len[a]!;
        if (len === 0) continue;
        const down = cols.down[a]!;
        const top = cols.top(a);
        if (home.fits(top)) list.add(mv(T2F, a, 0, 1), 0);
        for (let i = down; i < len; i++) {
          const card = cols.at(a, i);
          const code = CODE[card]!;
          const count = len - i;
          // What taking these cards does for the column they leave.
          const reveals = i === down && down > 0;
          const empties = i === 0;
          const below = i > down ? cols.at(a, i - 1) : NO_CARD;
          // Splitting a sequence that was built (X sits on `below` in suit-colour
          // order) is skipped unless `below` can then go home: X could only go
          // elsewhere, and `below` has nothing above it to go anywhere itself.
          const inSeq = below !== NO_CARD && WANT[below] === code;
          const stuck = inSeq && !home.fits(below);
          if (stuck && !(PROOFS && splits(s, a, i))) continue;
          const priority = reveals ? 10 - down : empties ? 15 : stuck ? 45 : inSeq ? 5 : 30;
          for (let b = 0; b < COLS; b++) {
            if (b === a || want[b] !== code) continue;
            list.add(mv(T2T, a, b, count), priority);
          }
          if (RANK[card] === 13 && firstEmpty >= 0 && i > 0) list.add(mv(T2T, a, firstEmpty, count), reveals ? 12 : 40);
        }
      }
      for (let suit = 0; PROOFS && suit < 4; suit++) {
        if (home.count[suit] === 0) continue;
        const card = home.top(suit);
        if (safe(home, card)) continue; // forced() would send it straight back
        for (let b = 0; b < COLS; b++) if (want[b] === CODE[card]) list.add(mv(F2T, suit, b, 1), 60);
        if (RANK[card] === 13 && firstEmpty >= 0) list.add(mv(F2T, suit, firstEmpty, 1), 60);
      }
      return list.writeTo(out, at);
    },

    play(s, m) {
      const { cols, home } = s;
      const from = FROM(m);
      let token = m;
      if (KIND(m) === F2T) {
        const card = home.top(from);
        home.take(card);
        cols.push(TO(m), card);
        return token;
      }
      if (KIND(m) === T2F) {
        const card = cols.pop(from);
        home.put(card);
        token |= card << 17;
      } else {
        cols.move(from, TO(m), COUNT(m));
      }
      return token | (cols.reveal(from) << 16);
    },

    undo(s, t) {
      const { cols, home } = s;
      const from = FROM(t);
      if (KIND(t) === F2T) {
        home.put(cols.pop(TO(t)));
        return;
      }
      if (FLIPPED(t)) cols.hide(from);
      if (KIND(t) === T2F) {
        cols.push(from, CARD(t));
        home.take(CARD(t));
      } else {
        cols.move(TO(t), from, COUNT(t));
      }
    },

    forced(s) {
      const { cols, home } = s;
      for (let c = 0; c < COLS; c++) {
        const t = cols.top(c);
        if (t !== NO_CARD && home.fits(t) && (PROOFS ? safe(home, t) : home.bare(t))) return mv(T2F, c, 0, 1);
      }
      return -1;
    },

    won: (s) => s.home.total === 52,

    hash(s, out) {
      // Columns are interchangeable; foundations follow from the rest.
      acc.lo = 0;
      acc.hi = 0;
      s.cols.addKeys(acc);
      finish(acc, out);
    },

    steps(s, m, out) {
      const from = pile('tableau', FROM(m));
      if (KIND(m) === F2T) out.push(moveStep(pile('foundation', FROM(m)), pile('tableau', TO(m)), 1));
      else if (KIND(m) === T2F) out.push(moveStep(from, pile('foundation', SUIT[s.cols.top(FROM(m))]!), 1));
      else out.push(moveStep(from, pile('tableau', TO(m)), COUNT(m)));
    },

    ...(!PROOFS && { whole: () => yukon({ proofs: true }) }),
    search: inWasm(yukonWasm(PROOFS, SCORE, WEIGHTS), BitSearch),
    bits: yukonBits(PROOFS, SCORE),

    dead,
    deadLate: true,

    hopeless: ({ cols }) => hopeless({ talon: [], thirds: false, cols }),

    // With proofs there is none, so it goes depth-first: that gets round every position soonest.
    ...(!PROOFS && {
      weights: WEIGHTS,
      score({ cols }: YukonState): number {
        let sum = 0;
        for (let c = 0; c < COLS; c++) {
          const down = cols.down[c]!;
          const n = cols.len[c]!;
          for (let i = 0; i < down; i++) sum += SCORE.down + SCORE.under * i;
          if (n > 0 && RANK[cols.at(c, 0)] === 13) sum -= SCORE.king;
          for (let i = down + 1; i < n; i++) if (fitsAlternate(cols.at(c, i), cols.at(c, i - 1))) sum -= SCORE.pair;
        }
        return sum;
      },
      mood: ({ home }: YukonState, likes: Int32Array): number => -home.count.reduce((sum, n, suit) => sum + n * likes[suit]!, 0),
    }),

    dump(s) {
      return `${s.cols.dump()}\nfound: ${Array.from(s.home.count).join(' ')}`;
    },
  };
  return game;
}
