import { describe, expect, it } from 'vitest';
import { formatCard } from '../../cards/cards.ts';
import { pack } from '../../cards/deck.ts';
import type { Layout } from '../../cards/layout.ts';
import { Solver } from '../../search/solve.ts';
import { checkGame } from '../../../test/check-game.ts';
import { blackHole } from './rules.ts';

const deal = (seed: number) => blackHole().deal(seed);

/** These fans, with every other card in the hole and `top` on it. */
function around(fans: string[][], top: string): Layout {
  const gone = pack().map((c) => formatCard(c)).filter((c) => c !== top && !fans.flat().includes(c));
  return { tableau: Array.from({ length: 17 }, (_, i) => fans[i] ?? []), foundation: [[...gone, top]] };
}
const count = (layout: Layout) => {
  const game = blackHole();
  return game.moves(game.load(layout), new Int32Array(game.maxMoves), 0);
};

describe('black hole', () => {
  checkGame(blackHole(), [1, 2, 3, 4].map(deal));

  it('starts from the Ace of spades, with 17 fans of three', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const { tableau, foundation } = deal(seed);
      expect(foundation).toEqual([['AS']]);
      expect(tableau!.map((f) => f.length)).toEqual(new Array(17).fill(3));
    }
  });

  it('wins nearly every deal that can be won, and proves the rest lost', () => {
    const solver = new Solver(blackHole());
    let solved = 0;
    let dead = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const { outcome } = solver.solve(deal(seed));
      if (outcome === 'solved') solved++;
      if (outcome === 'unsolvable') dead++;
    }
    expect(solved).toBeGreaterThanOrEqual(80);
    expect(solved + dead).toBeGreaterThanOrEqual(97);
  });

  it('goes one up or down, round the corner from King to Ace', () => {
    expect(count(around([['KS']], 'AH'))).toBe(1);
    expect(count(around([['AS']], 'KH'))).toBe(1);
    expect(count(around([['6S'], ['8D'], ['7C'], ['9C']], '7H'))).toBe(2);
  });

  it('of the same rank, a lone card waits for a taller fan', () => {
    expect(count(around([['6S'], ['2D', '6H'], ['3D', '6C']], '7H'))).toBe(2);
    expect(count(around([['6S'], ['6H']], '7H'))).toBe(1); // either will do
  });

  it('wants a card in the hole, and one pack', () => {
    expect(() => blackHole().load({ ...deal(1), foundation: [[]] })).toThrow();
    expect(() => blackHole().load({ tableau: [['AS', 'AS']], foundation: [['KH']] })).toThrow();
  });
});
