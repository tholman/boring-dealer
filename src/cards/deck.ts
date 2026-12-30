// Packs and dealing: how a game turns a seed into its opening layout. A deal
// is a seeded shuffle (rng.ts) of a pack, dealt from the front in the game's
// own order, so one seed names one deal in every runtime, and in any host
// that builds its packs and deals the same way (card.toys does).

import { seedOf, type Seed } from '../check.ts';
import { formatCard, type Card } from './cards.ts';
import { readCard, type Deal, type LayoutCard } from './layout.ts';
import { shuffle } from './rng.ts';

/** Suits in a standard pack's order: spades, hearts, diamonds, clubs. */
const STANDARD = [0, 1, 2, 3] as const;

/**
 * `copies` packs back to back, each holding `suits` (indexes into SUITS) in
 * the order given, every suit Ace to King. The order matters: it is what a
 * seed's shuffle starts from.
 */
export function pack(copies = 1, suits: readonly number[] = STANDARD): Card[] {
  const out: Card[] = [];
  for (let k = 0; k < copies; k++) for (const s of suits) for (let r = 0; r < 13; r++) out.push(s * 13 + r);
  return out;
}

/** Deals cards from the front of an ordered pack, as layout cards (`"QS"`, face down `"~QS"`). */
export class Dealer {
  private at = 0;

  private readonly cards: readonly Card[];

  constructor(cards: readonly Card[]) {
    this.cards = cards;
  }

  /** Cards not dealt yet. */
  get left(): number {
    return this.cards.length - this.at;
  }

  next(faceUp: boolean): string {
    if (this.at === this.cards.length) throw new Error('boring-dealer: dealt past the end of the pack');
    return formatCard(this.cards[this.at++]!, faceUp);
  }

  take(n: number, faceUp: boolean): string[] {
    const out: string[] = [];
    for (let i = 0; i < n; i++) out.push(this.next(faceUp));
    return out;
  }

  /** Every card left: the stock, usually. */
  rest(faceUp: boolean): string[] {
    return this.take(this.left, faceUp);
  }
}

/** A dealer over `cards` shuffled by `seed`. */
export function dealer(cards: readonly Card[], seed: number): Dealer {
  return new Dealer(shuffle(cards, seed));
}

/** `n` empty piles, for the groups a deal starts empty. */
export function empty(n: number): string[][] {
  return Array.from({ length: n }, () => []);
}

/** The two ways every game deals: by seed, or a pack in an order you give. */
export interface Deals<G extends string> {
  /** The opening layout for `seed`: the pack shuffled by it and dealt. One seed, one deal, in every runtime. */
  deal(seed: Seed): Deal<G>;
  /** The opening layout for a pack in your order, the first card dealt first. Throws unless it is this game's pack. */
  dealCards(cards: readonly LayoutCard[]): Deal<G>;
}

/** Both deals of a game, from its pack and how it lays the cards out. */
export function dealing<G extends string>(cards: readonly Card[], lay: (d: Dealer) => Deal<G>): Deals<G> {
  const sorted = (list: readonly Card[]) => list.slice().sort((a, b) => a - b).join();
  const whole = sorted(cards);
  return {
    deal: (seed) => lay(dealer(cards, seedOf(seed))),
    dealCards(order) {
      const given = order.map((c) => readCard(c).card);
      if (sorted(given) !== whole) throw new Error(`boring-dealer: dealCards needs this game's ${cards.length} cards, each as often as its pack holds it`);
      return lay(new Dealer(given));
    },
  };
}
