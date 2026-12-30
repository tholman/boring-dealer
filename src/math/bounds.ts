// Counting bounds that prove a position lost, for dead(): cheap, and only
// ever necessary conditions, so a position they call dead truly is.

/** Cards of rank r that could be played just before a tableau card: on the tableau, in the stock, or the pile's top. */
function supply(table: Uint8Array, stock: Uint8Array, top: number, r: number, wrap: boolean): number {
  if (r < 1 || r > 13) {
    if (!wrap) return 0;
    r = r < 1 ? 13 : 1;
  }
  return table[r]! + stock[r]! + (r === top ? 1 : 0);
}

/**
 * For games that clear a tableau onto one pile, a card one rank away from
 * the pile's top at a time (Golf, TriPeaks). Every tableau card needs a card
 * one rank away played just before it, and each card can be that for only
 * one successor. True when some rank has more tableau cards than possible
 * predecessors. `table` and `stock`
 * count cards by rank (index 1..13); `top` is the pile's rank, 0 if empty;
 * `wrap`: King and Ace are neighbours.
 */
export function starved(table: Uint8Array, stock: Uint8Array, top: number, wrap: boolean): boolean {
  for (let r = 1; r <= 13; r++) {
    const need = table[r]!;
    if (need === 0) continue;
    const below = supply(table, stock, top, r - 1, wrap);
    const above = supply(table, stock, top, r + 1, wrap);
    if (need > below + above) return true;
  }
  return false;
}

/**
 * The same with groups of ranks counted too, where King and Ace are no
 * neighbours: true when the tableau cards can't all have a predecessor each.
 * One card to eat for a 2 and for a 4 is enough for either, not for both.
 * Going up the ranks, a card takes from the rank below before the one above,
 * which nobody else below wants; no other choice does better (Hall's theorem).
 */
export function unmatched(table: Uint8Array, stock: Uint8Array, top: number): boolean {
  const left = Array.from({ length: 15 }, (_, r) => supply(table, stock, top, r, false));
  for (let r = 1; r <= 13; r++) {
    const over = Math.max(0, table[r]! - left[r - 1]!);
    left[r + 1]! -= over;
    if (left[r + 1]! < 0) return true;
  }
  return false;
}

/**
 * True when some run of neighbouring ranks on the tableau can't be started:
 * no stock card, nor the pile's top, is one rank away from any of it. A 5 and
 * a 6 could follow each other, but something else has to come first.
 */
export function unstarted(table: Uint8Array, stock: Uint8Array, top: number): boolean {
  const free = (r: number) => r >= 1 && r <= 13 && (stock[r]! > 0 || r === top);
  for (let r = 1; r <= 13; r++) {
    if (table[r] === 0) continue;
    let started = false;
    for (; r <= 13 && table[r]! > 0; r++) started ||= free(r - 1) || free(r + 1);
    if (!started) return true;
  }
  return false;
}
