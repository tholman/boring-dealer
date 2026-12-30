// Cards as bits. Black and red cards each get a 26-bit lane of one integer:
// bit = (rank - 1) * 2 + suit within the colour, so shifting a lane by 2 goes
// up or down a rank, and the two cards that could hold a card sit side by side
// in the other lane. A lane id is colour << 5 | bit; JS shifts use only the low
// five bits, so `1 << id` is the card's bit in its lane.

/** No card: the id of an empty column's top. */
export const NONE = 63;

/** Card code (suit * 13 + rank - 1; spades, hearts, diamonds, clubs) to lane id. */
export const LANE = Uint8Array.from({ length: 52 }, (_, c) => {
  const suit = (c / 13) | 0;
  return ((suit === 1 || suit === 2 ? 1 : 0) << 5) | ((c % 13) * 2 + (suit >= 2 ? 1 : 0));
});

/** Rank 1..13 of a lane id. */
export const rankOfLane = (id: number): number => ((id & 31) >> 1) + 1;

/** The lower of the two ids that could hold `id` in alternating colours; the other is one more. Not for kings. */
export const parentOf = (id: number): number => (((id >> 5) ^ 1) << 5) | (((id & 31) | 1) + 1);

/** `id` can go on the card `on`: a rank lower, the other colour. Never on NONE. */
export const sitsOn = (id: number, on: number): boolean => on !== NONE && (parentOf(id) | 1) === (on | 1);

/** Which of the two cards that could hold `id` are among these lanes, as two bits. A king's shift runs past the last card, to none. */
export const parentsAmong = (id: number, black: number, red: number): number => ((id < 32 ? red : black) >>> (((id & 31) | 1) + 1)) & 3;
