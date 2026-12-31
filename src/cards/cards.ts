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

// Every name there is, made once: a win names hundreds.
const named = (before: string, suits: string): readonly string[] => Array.from({ length: 52 }, (_, c) => before + RANK_NAMES[RANK[c]! - 1] + suits[SUIT[c]!]);
const UP = named('', SUIT_LETTERS);
const DOWN = named('~', SUIT_LETTERS);
const SHOWN = named('', '♠♥♦♣');

/** `"10H"`, `"AS"`; face down with a leading `~`. */
export const formatCard = (c: Card, faceUp = true): string => (faceUp ? UP : DOWN)[c]!;

/** `"10♥"`. */
export const showCard = (c: Card): string => SHOWN[c]!;

/** A card, and which way it lies. */
export interface Laid {
  readonly card: Card;
  readonly faceUp: boolean;
}
const LAID = new Map<string, Laid>();
UP.forEach((name, card) => LAID.set(name, { card, faceUp: true }));
DOWN.forEach((name, card) => LAID.set(name, { card, faceUp: false }));

/** Reads `"10H"`, `"as"`, `"TD"`; a leading `~` means face down. */
export function parseCard(text: string): Laid {
  const laid = LAID.get(text);
  if (laid) return laid;
  let t = text.trim().toUpperCase();
  const faceUp = !t.startsWith('~');
  if (!faceUp) t = t.slice(1);
  const suit = SUIT_LETTERS.indexOf(t.slice(-1));
  const name = t.slice(0, -1) === 'T' ? '10' : t.slice(0, -1);
  const rank = RANK_NAMES.indexOf(name) + 1;
  if (suit < 0 || rank < 1) throw new Error(`boring-dealer: can't read card "${text}"`);
  return { card: card(rank, suit), faceUp };
}
