// Foundations, and when a card may go home for good. A card sent home early
// can strand a card that needed to land on it; these rules say when that can
// no longer happen, so the search may play the move without branching.

import { RANK, RED, SUIT, type Card } from '../cards/cards.ts';
import type { PileData } from '../cards/layout.ts';

/** Same-colour partner suit: spades and clubs, hearts and diamonds. */
const PARTNER = [3, 2, 1, 0];

/** Four foundations, one per suit in SUITS order, each built up from the Ace. */
export class SuitFoundations {
  /** Cards home per suit. */
  readonly count = new Uint8Array(4);
  /** Cards home in all. */
  total = 0;

  /** Reads four piles, each its suit from the Ace up. Throws on one out of order. */
  load(piles: readonly PileData[]): void {
    piles.forEach((p, suit) => {
      p.cards.forEach((c, i) => {
        if (SUIT[c] !== suit || RANK[c] !== i + 1) throw new Error(`boring-dealer: foundation ${suit} out of order`);
      });
      this.count[suit] = p.cards.length;
      this.total += p.cards.length;
    });
  }

  /** `card` is next on its suit's foundation. */
  fits(card: Card): boolean {
    return this.count[SUIT[card]!] === RANK[card]! - 1;
  }

  put(card: Card): void {
    this.count[SUIT[card]!]!++;
    this.total++;
  }

  take(card: Card): void {
    this.count[SUIT[card]!]!--;
    this.total--;
  }

  /** The top card of a suit's foundation, which must hold one. */
  top(suit: number): Card {
    return suit * 13 + this.count[suit]! - 1;
  }

  /**
   * No tableau card can ever need `card` again: both opposite-colour
   * foundations hold rank - 1, so nothing is left to land on it, and its
   * partner suit holds rank - 2. Aces and twos always go.
   */
  safe(card: Card): boolean {
    const r = RANK[card]!;
    if (r <= 2) return true;
    const red = RED[card]!;
    return this.count[red ? 0 : 1]! >= r - 1 && this.count[red ? 3 : 2]! >= r - 1 && this.count[PARTNER[SUIT[card]!]!]! >= r - 2;
  }

  /** Nothing is left to land on `card`: both opposite-colour cards one rank lower are home. Aces never host anything. */
  bare(card: Card): boolean {
    const r = RANK[card]!;
    if (r === 1) return true;
    const red = RED[card]!;
    return this.count[red ? 0 : 1]! >= r - 1 && this.count[red ? 3 : 2]! >= r - 1;
  }
}

/** Two packs built in suit: nothing can still want `card` once both copies of the next lower card are home (`copies` per card). */
export const bareInSuit = (copies: Uint8Array, card: Card): boolean => RANK[card] === 1 || copies[card - 1] === 2;
