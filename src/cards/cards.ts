// Cards as small integers, so states pack into typed arrays and compare as
// numbers. A card is suit * 13 + (rank - 1): 0..51. Copies of a card in a
// multi-deck game share its code; nothing in the solver needs to tell them apart.

export type Card = number;
export type Suit = 'spades' | 'hearts' | 'diamonds' | 'clubs';

/** Suit order everywhere in the dealer: suit-bound foundation i holds SUITS[i]. */
export const SUITS: readonly Suit[] = ['spades', 'hearts', 'diamonds', 'clubs'];

/** Marks an empty slot in a typed-array state (a free cell, say). */
export const NO_CARD = 255;

export const card = (rank: number, suit: number): Card => suit * 13 + rank - 1;

/** Lookup tables, faster than the arithmetic in hot loops. Index by card. */
export const RANK = Uint8Array.from({ length: 52 }, (_, c) => (c % 13) + 1);
export const SUIT = Uint8Array.from({ length: 52 }, (_, c) => (c / 13) | 0);
/** 1 for hearts and diamonds. */
export const RED = Uint8Array.from({ length: 52 }, (_, c) => +(SUIT[c] === 1 || SUIT[c] === 2));

export const rankOf = (c: Card): number => RANK[c]!;
export const suitOf = (c: Card): number => SUIT[c]!;
export const isRed = (c: Card): boolean => RED[c] === 1;

const RANK_NAMES = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUIT_LETTERS = 'SHDC';

/** `"10H"`, `"AS"`; face down with a leading `~`. */
export function formatCard(c: Card, faceUp = true): string {
  return (faceUp ? '' : '~') + RANK_NAMES[RANK[c]! - 1] + SUIT_LETTERS[SUIT[c]!];
}

/** Reads `"10H"`, `"as"`, `"TD"`; a leading `~` means face down. */
export function parseCard(text: string): { card: Card; faceUp: boolean } {
  let t = text.trim().toUpperCase();
  const faceUp = !t.startsWith('~');
  if (!faceUp) t = t.slice(1);
  const suit = SUIT_LETTERS.indexOf(t.slice(-1));
  const name = t.slice(0, -1) === 'T' ? '10' : t.slice(0, -1);
  const rank = RANK_NAMES.indexOf(name) + 1;
  if (suit < 0 || rank < 1) throw new Error(`boring-dealer: can't read card "${text}"`);
  return { card: card(rank, suit), faceUp };
}
