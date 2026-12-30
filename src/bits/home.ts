// Four foundations in one word: how many cards of each suit are home, 4 bits
// each, spades, clubs, hearts, diamonds, so a colour is a byte. The packed
// form of math/home.ts.

/** Every card is home. */
export const ALL_HOME = 0xdddd;

/** Shift of a suit's count (S, H, D, C). */
export const SUIT_SHIFT = Uint8Array.of(0, 8, 12, 4);

/** Shift of the count of a lane id's suit. */
export const homeShift = (id: number): number => ((id >> 5) << 3) | ((id & 1) << 2);

/** Packs counts by suit. */
export function packHome(count: ArrayLike<number>): number {
  let home = 0;
  for (let suit = 0; suit < 4; suit++) home |= count[suit]! << SUIT_SHIFT[suit]!;
  return home;
}

/** Cards home in all. */
export const homeTotal = (home: number): number => (home & 15) + ((home >>> 4) & 15) + ((home >>> 8) & 15) + (home >>> 12);

/** `id` is home. */
export const isHome = (home: number, id: number): boolean => ((home >>> homeShift(id)) & 15) > (id & 31) >> 1;

/** `id` is next on its foundation. */
export const fitsHome = (home: number, id: number): boolean => ((home >>> homeShift(id)) & 15) === (id & 31) >> 1;

/** The next card of each black suit, as a lane. A whole suit's next is past the last card. */
export const nextBlack = (home: number): number => (1 << (2 * (home & 15))) | (2 << (2 * ((home >>> 4) & 15)));
/** The next card of each red suit, as a lane. */
export const nextRed = (home: number): number => nextBlack(home >>> 8);

/** No tableau card can ever need `id` again (SuitFoundations.safe). */
export function safeHome(home: number, id: number): boolean {
  const below = (id & 31) >> 1; // rank - 1
  if (below <= 1) return true;
  const other = home >>> (((id >> 5) ^ 1) << 3);
  return (other & 15) >= below && ((other >>> 4) & 15) >= below && ((home >>> homeShift(id ^ 1)) & 15) >= below - 1;
}
