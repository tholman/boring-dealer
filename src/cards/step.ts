// What a game says a move does: which piles, and how many cards. moves.ts turns
// these into the moves people see, card by card.

export interface PileRef {
  group: string;
  index: number;
}

export type Step =
  /** Move the top `count` cards of `from` onto `to`. */
  | { type: 'move'; from: PileRef; to: PileRef; count: number }
  /** Deal from the stock (to the waste, or a row onto the tableau). */
  | { type: 'deal' }
  /** Turn the waste back into the stock. */
  | { type: 'redeal' }
  /** Discard the top cards of these piles together (Pyramid's pairs). */
  | { type: 'remove'; piles: PileRef[] };

/** A pile in a step: `pile('tableau', 3)`. */
export const pile = (group: string, index = 0): PileRef => ({ group, index });

/** Move the top `count` cards of `from` onto `to`. */
export const moveStep = (from: PileRef, to: PileRef, count = 1): Step => ({ type: 'move', from, to, count });
