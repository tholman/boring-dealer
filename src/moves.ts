// A win as moves a person (or a page) can play. The search only says which
// piles; following the cards along lets each move name them.

import type { Card } from './cards/cards.ts';
import { formatCard } from './cards/cards.ts';
import { readCard, type Layout } from './cards/layout.ts';
import type { PileRef, Step } from './cards/step.ts';
import type { Game } from './game.ts';

export type { PileRef } from './cards/step.ts';

export type Move =
  /** These cards, lowest in the pile first, go from the top of one pile to another. */
  | { type: 'move'; cards: string[]; from: PileRef; to: PileRef; text: string }
  /** Turn up the next card or cards of the stock. */
  | { type: 'draw'; text: string }
  /** Turn the waste back into the stock. */
  | { type: 'redeal'; text: string }
  /** Take the top cards of these piles away together. */
  | { type: 'remove'; cards: string[]; piles: PileRef[]; text: string };

/** Where a game's stock goes when it is dealt from. */
export interface StockRule {
  readonly to: string;
  /** Cards dealt at a time. */
  readonly count: number;
  /** One on each pile, from the first; otherwise all on the first. */
  readonly spread?: boolean;
  /** The cards on the piles close up first, and the stock fills the ones after them, up to `count`. */
  readonly closes?: boolean;
  /** The waste goes back as it lies, rather than turned over. */
  readonly reverse?: boolean;
}

/** `"10♥"`. */
const show = (c: Card): string => formatCard(c).replace(/.$/, (s) => ({ S: '♠', H: '♥', D: '♦', C: '♣' })[s]!);

/** Follows `steps` from `layout`, and tells them card by card. */
export function tell(game: Pick<Game, 'id' | 'stock'>, layout: Layout, steps: readonly Step[]): Move[] {
  const piles = new Map<string, Card[]>();
  for (const [group, list] of Object.entries(layout)) list?.forEach((pile, i) => piles.set(`${group} ${i}`, pile.map((c) => readCard(c).card)));
  const at = ({ group, index }: PileRef): Card[] => {
    const key = `${group} ${index}`;
    if (!piles.has(key)) piles.set(key, []);
    return piles.get(key)!;
  };
  const one = (group: string) => at({ group, index: 0 });

  return steps.map((step): Move => {
    switch (step.type) {
      case 'move': {
        const from = at(step.from);
        const to = at(step.to);
        const cards = from.splice(from.length - step.count);
        const what = cards.length === 1 ? show(cards[0]!) : `${show(cards[0]!)} to ${show(cards[cards.length - 1]!)}`;
        const text = `${what} ${onto(step.to, to)}`;
        to.push(...cards);
        return { type: 'move', cards: cards.map((c) => formatCard(c)), from: step.from, to: step.to, text };
      }
      case 'deal': {
        const { stock } = game;
        if (!stock) throw new Error(`boring-dealer: ${game.id} deals from its stock, but doesn't say where to (stock)`);
        if (stock.closes) {
          const cards = Array.from({ length: stock.count }, (_, index) => at({ group: stock.to, index }).splice(0)).flat();
          while (cards.length < stock.count && one('stock').length > 0) cards.push(one('stock').pop()!);
          cards.forEach((c, index) => at({ group: stock.to, index }).push(c));
          return { type: 'draw', text: 'close up, and fill up from the stock' };
        }
        for (let i = 0; i < stock.count && one('stock').length > 0; i++) at({ group: stock.to, index: stock.spread ? i : 0 }).push(one('stock').pop()!);
        return { type: 'draw', text: 'draw from the stock' };
      }
      case 'redeal': {
        const waste = one('waste').splice(0);
        one('stock').push(...(game.stock?.reverse ? waste : waste.reverse()));
        return { type: 'redeal', text: 'turn the waste over' };
      }
      case 'remove': {
        const cards = step.piles.map((p) => at(p).pop()!);
        return { type: 'remove', cards: cards.map((c) => formatCard(c)), piles: step.piles, text: `take away ${cards.map(show).join(' and ')}` };
      }
    }
  });

  function onto({ group }: PileRef, pile: readonly Card[]): string {
    // One foundation is a pile to play on (Golf); several are where suits go home.
    if (group === 'foundation' && (layout[group]?.length ?? 0) !== 1) return 'to the foundation';
    if (pile.length > 0) return `onto ${show(pile[pile.length - 1]!)}`;
    return group === 'tableau' ? 'to an empty column' : `to an empty ${group}`;
  }
}
