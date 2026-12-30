// Tableau columns, all in one typed array. Column c holds its cards bottom
// first at col[c << 7, (c << 7) + len[c]), the bottom down[c] of them face
// down; slots above a column's length are garbage. Every column has room for
// 128 cards, more than two packs: a fixed shift instead of a stride keeps the
// hot paths constant-folded. What games do to columns lives here: every
// change undoable exactly, nothing allocated.

import { NO_CARD, RANK, SUIT, formatCard, type Card } from '../cards/cards.ts';
import type { PileData } from '../cards/layout.ts';
import { fitsAlternate, fitsSuit } from './build.ts';
import { SEED_A, SEED_B, fmix, type Hash64, type Hasher } from './hash.ts';

/** Room per column, as a shift: 128 cards. */
const SHIFT = 7;

export class Columns {
  readonly col: Uint8Array;
  readonly len: Uint8Array;
  readonly down: Uint8Array;

  readonly count: number;

  constructor(count: number) {
    this.count = count;
    this.col = new Uint8Array(count << SHIFT);
    this.len = new Uint8Array(count);
    this.down = new Uint8Array(count);
  }

  /**
   * Fills the columns from piles, bottom first. With `faceDown`, a pile's
   * face-down cards must all lie under its face-up ones; without, every card
   * counts as face up. Throws on a pile that breaks that or holds over `max`.
   */
  load(piles: readonly PileData[], faceDown: boolean, max = 1 << SHIFT): void {
    piles.forEach((p, c) => {
      if (p.cards.length > max) throw new Error(`boring-dealer: a column holds at most ${max} cards`);
      this.col.set(p.cards, c << SHIFT);
      this.len[c] = p.cards.length;
      let d = 0;
      if (faceDown) {
        while (d < p.up.length && !p.up[d]) d++;
        for (let i = d; i < p.up.length; i++) if (!p.up[i]) throw new Error('boring-dealer: a face-down card above a face-up one');
      }
      this.down[c] = d;
    });
  }

  /** The top card of column c, or NO_CARD. */
  top(c: number): Card {
    const n = this.len[c]!;
    return n ? this.col[(c << SHIFT) + n - 1]! : NO_CARD;
  }

  /** Card i of column c, from the bottom. */
  at(c: number, i: number): Card {
    return this.col[(c << SHIFT) + i]!;
  }

  push(c: number, card: Card): void {
    this.col[(c << SHIFT) + this.len[c]!++] = card;
  }

  pop(c: number): Card {
    return this.col[(c << SHIFT) + --this.len[c]!]!;
  }

  /** Moves the top n cards of column a onto column b, in order. (A plain loop: moves are a few cards, where copyWithin's call costs more.) */
  move(a: number, b: number, n: number): void {
    const col = this.col;
    let from = (a << SHIFT) + this.len[a]! - n;
    let to = (b << SHIFT) + this.len[b]!;
    for (const end = from + n; from < end; ) col[to++] = col[from++]!;
    this.len[a]! -= n;
    this.len[b]! += n;
  }

  /** Turns column c's top card face up if it is down. Returns 1 if it did (for an undo token), else 0. */
  reveal(c: number): number {
    const n = this.len[c]!;
    if (n !== 0 && this.down[c] === n) {
      this.down[c]!--;
      return 1;
    }
    return 0;
  }

  /** Takes back a reveal() of column c that returned 1. */
  hide(c: number): void {
    this.down[c]!++;
  }

  /** The first empty column, or -1. */
  firstEmpty(): number {
    for (let c = 0; c < this.count; c++) if (this.len[c] === 0) return c;
    return -1;
  }

  /** How many columns are empty. */
  empties(): number {
    let n = 0;
    for (let c = 0; c < this.count; c++) if (this.len[c] === 0) n++;
    return n;
  }

  /** Cards in the face-up run on top of column c that builds down in alternating colours. */
  alternateRun(c: number): number {
    const n = this.len[c]!;
    if (n === 0) return 0;
    const base = (c << SHIFT);
    const floor = base + this.down[c]!;
    let i = base + n - 1;
    while (i > floor && fitsAlternate(this.col[i]!, this.col[i - 1]!)) i--;
    return base + n - i;
  }

  /** Cards in the face-up run on top of column c that builds down in suit. */
  suitRun(c: number): number {
    const n = this.len[c]!;
    if (n === 0) return 0;
    const base = (c << SHIFT);
    const floor = base + this.down[c]!;
    let i = base + n - 1;
    while (i > floor && fitsSuit(this.col[i]!, this.col[i - 1]!)) i--;
    return base + n - i;
  }

  /** The suit of a whole K..A run of one suit, face up on top of column c, or -1. */
  fullRun(c: number): number {
    const n = this.len[c]!;
    if (n - this.down[c]! < 13) return -1;
    const at = (c << SHIFT) + n - 1;
    const ace = this.col[at]!;
    if (RANK[ace] !== 1) return -1;
    for (let i = 1; i < 13; i++) if (this.col[at - i] !== ace + i) return -1;
    return SUIT[ace]!;
  }

  /** Takes the whole run fullRun() found off column c. */
  liftRun(c: number): void {
    this.len[c]! -= 13;
  }

  /** Puts a whole K..A run of `suit` back on column c. */
  dropRun(c: number, suit: number): void {
    const base = (c << SHIFT) + this.len[c]!;
    for (let i = 0; i < 13; i++) this.col[base + i] = suit * 13 + 12 - i;
    this.len[c]! += 13;
  }

  /** Cards sitting above a lower-ranked card of their column: each must move before that card can go home. */
  blocked(): number {
    let blocked = 0;
    for (let c = 0; c < this.count; c++) {
      let low = 14;
      for (let i = (c << SHIFT), end = i + this.len[c]!; i < end; i++) {
        const r = RANK[this.col[i]!]!;
        if (r > low) blocked++;
        else low = r;
      }
    }
    return blocked;
  }

  /** Cards above the lowest-ranked card of column c, once its top `taken` cards are gone. */
  aboveLowest(c: number, taken: number): number {
    const n = this.len[c]! - taken;
    if (n <= 0) return 0;
    const base = (c << SHIFT);
    let low = 14;
    let at = 0;
    for (let i = 0; i < n; i++) {
      const r = RANK[this.col[base + i]!]!;
      if (r < low) {
        low = r;
        at = i;
      }
    }
    return n - 1 - at;
  }

  /**
   * Adds columns from..to-1 to an order-free key (math/hash addInto): columns
   * that trade places play the same. A column's face-down count is in its key.
   * The Hasher's two lanes, inlined: this is the hottest loop in most games.
   */
  addKeys(acc: Hash64, from = 0, to = this.count): void {
    const col = this.col;
    let lo = acc.lo;
    let hi = acc.hi;
    for (let c = from; c < to; c++) {
      const seed = 1 + this.down[c]!;
      let a = SEED_A ^ seed;
      let b = SEED_B ^ Math.imul(seed, 0x9e3779b1);
      for (let i = c << SHIFT, end = i + this.len[c]!; i < end; i++) {
        const x = col[i]!;
        a = Math.imul(a ^ x, 0x01000193);
        b = Math.imul(b ^ x, 0x5bd1e995);
        b ^= b >>> 15;
      }
      lo = (lo + fmix(a)) >>> 0;
      hi = (hi + Math.imul(fmix(b ^ 0x27d4eb2d) | 1, 0x2545f491)) >>> 0;
    }
    acc.lo = lo;
    acc.hi = hi;
  }

  /** Adds column c's cards (or its lowest n), bottom first, to a running Hasher: for keys where a column's place matters. */
  addCards(hasher: Hasher, c: number, n = this.len[c]!): Hasher {
    return hasher.addRange(this.col, c << SHIFT, (c << SHIFT) + n);
  }

  /** One line per column, `t1: ~QS 4H`, for dump(). */
  dump(): string {
    const lines: string[] = [];
    for (let c = 0; c < this.count; c++) {
      const cards: string[] = [];
      for (let i = 0; i < this.len[c]!; i++) cards.push(formatCard(this.col[(c << SHIFT) + i]!, i >= this.down[c]!));
      lines.push(`t${c + 1}: ${cards.join(' ')}`);
    }
    return lines.join('\n');
  }
}
