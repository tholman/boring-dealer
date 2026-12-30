// Cards left of each rank, counted in two integers, for the games that play
// one rank up or down (Golf, TriPeaks): all thirteen are tested in a few adds.

/** One card of rank r in the two count words: ranks 1, 3, .. 13 and 2, 4, .. 12, lowest first. */
export const ODD = Int32Array.from({ length: 16 }, (_, r) => (r & 1 && r <= 13 ? 1 << (2 * (r - 1)) : 0));
export const EVEN = Int32Array.from({ length: 16 }, (_, r) => (r && !(r & 1) && r <= 12 ? 1 << (2 * (r - 2)) : 0));
/** The counts in the even word; the bits above say how many cards are left. */
export const COUNTS = 0xffffff;
export const LEFT = 24;

/** Some rank's `need` (0..5) is over its `supply` (0..8), four bits a rank. */
export function short(supply: number, need: number): boolean {
  const seven = supply - ((supply >>> 3) & 0x1111111); // an 8 reads as 7, so nothing carries
  return ((seven + 0x8888888 - need) & 0x8888888) !== 0x8888888;
}

/**
 * Can't every card needed have a card of its own, a rank away? A group of ranks
 * can want more than its neighbours hold though no one rank does. `need` and `have`
 * are count words, `left` what the rank under the first has to give. Lowest rank first,
 * each taking from below before above, is the best there is, so what it says is exact.
 */
export function shortGroup(need: number, have: number, left: number): boolean {
  let bad = 0;
  for (let i = 0; i < 28; i += 4) {
    const over = ((need >>> i) & 15) - left;
    left = ((have >>> i) & 15) - (over & ~(over >> 31));
    bad |= left;
  }
  return bad < 0;
}

/**
 * Some run of neighbouring ranks still to play (count words) has nothing to start it:
 * no card of `free` next to any of it. Two cards can each be the other's match, but
 * then neither goes first.
 */
export function noStart(odd: number, even: number, freeOdd: number, freeEven: number): boolean {
  const ranks = ranksIn(odd, even);
  const free = ranksIn(freeOdd, freeEven);
  const start = ((free << 2) | (free >>> 2)) & ranks;
  // From the lowest rank of each run a carry climbs until it meets a start, or comes out on top.
  const gaps = ranks << 1;
  return ((((ranks & ~start) | gaps) + (ranks & ~(ranks << 2))) & ~(ranks | gaps) & 0x5555555) !== 0;
}

/** Which ranks have a card: rank r at bit 2r - 2. */
function ranksIn(odd: number, even: number): number {
  odd |= odd >>> 1;
  even |= even >>> 1;
  return ((odd | (odd >>> 2)) & 0x1111111) | (((even | (even >>> 2)) & 0x1111111) << 2);
}
