import { describe, expect, it } from 'vitest';
import type { Game } from '../game.ts';
import { klondike, pyramid, yukon } from '../games/index.ts';
import { Solver } from './solve.ts';

const games: Record<string, Game> = { 'draw 1': klondike({ draw: 1 }), 'draw 3': klondike({ draw: 3 }), reverse: klondike({ draw: 3, reverse: true }), yukon: yukon(), pyramid: pyramid() };
const hopeless = (game: Game, layout: ReturnType<Game['deal']>) => game.hopeless!(game.load(layout));

describe.each(Object.entries(games))('hopeless: %s', (_, game) => {
  it('is never said of a deal that is won, and is of some', () => {
    const solver = new Solver(game);
    let lost = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const layout = game.deal(seed);
      if (!hopeless(game, layout)) continue;
      lost++;
      expect(solver.solve(layout, { maxStates: 30_000 }).outcome, `seed ${seed}`).not.toBe('solved');
    }
    expect(lost).toBeGreaterThan(0);
  });
});

// Asked at once, so the WebAssembly answers too: it once crashed on a talon with nothing in it.
it.each(Object.entries(games).slice(0, 3))('hopeless: %s, with a short talon or none', (_, game) => {
  const weights = game.weights as { doubt: number };
  const was = weights.doubt;
  weights.doubt = 1;
  try {
    const suit = (s: string) => ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].map((r) => r + s);
    for (let left = 0; left <= 4; left++) {
      const rest = suit('H').slice(1);
      const stock = rest.splice(3, left).map((c) => `~${c}`);
      const down = rest.map((c, i) => (i < rest.length - 1 ? `~${c}` : c)); // low ones under high ones
      const layout = { tableau: [down, [], [], [], [], [], []], stock: [stock], waste: [[]], foundation: [suit('S'), ['AH'], suit('D'), suit('C')] };
      expect(new Solver(game).solve(layout).outcome, `${left} cards`).toBe('solved');
    }
  } finally {
    weights.doubt = was;
  }
});
