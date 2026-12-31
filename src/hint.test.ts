import { describe, expect, it } from 'vitest';
import { GAMES } from '../test/games.ts';
import { freecell } from './games/freecell/rules.ts';
import { klondike } from './games/klondike/rules.ts';
import { hint } from './hint.ts';
import { solve } from './search/solve.ts';

/** The same layout, its face-down cards in the opposite order. */
const swapped = (layout: { readonly [group: string]: string[][] }) => {
  const down = Object.values(layout).flat(2).filter((c) => c.startsWith('~'));
  return Object.fromEntries(Object.entries(layout).map(([g, piles]) => [g, piles.map((p) => p.map((c) => (c.startsWith('~') ? down.pop()! : c)))]));
};

describe('hint', () => {
  it('counts the arrangements each step wins, the same every time', () => {
    const game = klondike({ draw: 3 });
    const deal = game.deal(4);
    const hints = hint(game, deal, { samples: 12 });
    expect(hints.length).toBeGreaterThan(0);
    expect(hints.every((h) => h.samples === 12)).toBe(true);
    expect(hints.map((h) => h.wins)).toEqual(hints.map((h) => h.wins).sort((a, b) => b - a));
    expect(hints.reduce((n, h) => n + h.wins, 0)).toBeLessThanOrEqual(12);
    expect(hint(game, deal, { samples: 12 })).toEqual(hints);
  });

  it('never depends on where the hidden cards really are', () => {
    for (const game of [klondike({ draw: 1 }), klondike({ draw: 3 })]) {
      const deal = game.deal(4);
      expect(swapped(deal)).not.toEqual(deal);
      expect(hint(game, swapped(deal), { samples: 8 })).toEqual(hint(game, deal, { samples: 8 }));
    }
  });

  it.each(Object.entries(GAMES))('%s: the best alone is the first of them all', (_, make) => {
    const game = make();
    for (let seed = 1; seed <= 6; seed++) {
      const all = hint(game, game.deal(seed), { samples: 9, maxStates: 400 });
      expect(hint(game, game.deal(seed), { samples: 9, maxStates: 400, best: true })[0]?.step).toEqual(all[0]?.step);
    }
  });

  it('with every card in sight, is the first step of the solution', () => {
    const game = freecell();
    const deal = game.deal(1);
    expect(hint(game, deal)).toEqual([{ step: solve(game, deal).steps![0], wins: 1, samples: 1 }]);
  });

  it('is empty when nothing wins', () => {
    expect(hint(freecell(), freecell().deal(2), { maxStates: 1 })).toEqual([]);
  });
});
