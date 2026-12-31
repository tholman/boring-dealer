// A win as moves a person (or a page) can play. The search only says which
// piles; following the cards along lets each move name them.

import type { Card } from './cards/cards.ts';
import { formatCard, showCard as show } from './cards/cards.ts';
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

/** Follows `steps` from `layout`, and tells them card by card. */
export function tell(game: Pick<Game, 'id' | 'stock'>, layout: Layout, steps: readonly Step[]): Move[] {
  const groups = new Map<string, Card[][]>();
  for (const [group, piles] of Object.entries(layout)) groups.set(group, (piles ?? []).map((pile) => pile.map((c) => readCard(c).card)));
  const at = (group: string, index: number): Card[] => {
    let piles = groups.get(group);
    if (!piles) groups.set(group, (piles = []));
    return (piles[index] ??= []);
  };
  const one = (group: string) => at(group, 0);

  return steps.map((step): Move => {
    switch (step.type) {
      case 'move': {
        const from = at(step.from.group, step.from.index);
        const to = at(step.to.group, step.to.index);
        if (step.count === 1) {
          const card = from.pop()!;
          const text = `${show(card)} ${onto(step.to, to)}`;
          to.push(card);
          return { type: 'move', cards: [formatCard(card)], from: step.from, to: step.to, text };
        }
        const cards = from.splice(from.length - step.count);
        const text = `${show(cards[0]!)} to ${show(cards[cards.length - 1]!)} ${onto(step.to, to)}`;
        for (const c of cards) to.push(c);
        return { type: 'move', cards: cards.map((c) => formatCard(c)), from: step.from, to: step.to, text };
      }
      case 'deal': {
        const { stock } = game;
        if (!stock) throw new Error(`boring-dealer: ${game.id} deals from its stock, but doesn't say where to (stock)`);
        if (stock.closes) {
          const cards: Card[] = [];
          for (let i = 0; i < stock.count; i++) {
            const pile = at(stock.to, i);
            while (pile.length > 0) cards.push(pile.pop()!); // one at most
          }
          while (cards.length < stock.count && one('stock').length > 0) cards.push(one('stock').pop()!);
          for (const [i, c] of cards.entries()) at(stock.to, i).push(c);
          return { type: 'draw', text: 'close up, and fill up from the stock' };
        }
        for (let i = 0; i < stock.count && one('stock').length > 0; i++) at(stock.to, stock.spread ? i : 0).push(one('stock').pop()!);
        return { type: 'draw', text: 'draw from the stock' };
      }
      case 'redeal': {
        const waste = one('waste').splice(0);
        one('stock').push(...(game.stock?.reverse ? waste : waste.reverse()));
        return { type: 'redeal', text: 'turn the waste over' };
      }
      case 'remove': {
        const cards = step.piles.map((p) => at(p.group, p.index).pop()!);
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
