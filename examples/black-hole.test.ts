import { dealerFor } from 'boring-dealer';
import { describe, expect, it } from 'vitest';
import { checkBits } from '../test/check-bits.ts';
import { checkGame } from '../test/check-game.ts';
import { blackHole } from './black-hole.ts';

describe('black hole, a game of your own', () => {
  checkGame(blackHole());
  checkBits(blackHole());

  it('gets everything the built-in games have', () => {
    const dealer = dealerFor(blackHole());
    const deal = dealer.deal('hello', { difficulty: 'easy' });
    expect(deal.solution).toHaveLength(51);
    expect(dealer.solve(deal.table)).toMatchObject({ result: 'won', moves: deal.solution });
    expect(dealer.difficulty(deal.table)).toBe('easy');
    expect(dealer.hint(deal.table)?.text).toMatch(/^\S+ onto A♠$/);
  });

  it('every win it finds is legal', () => {
    const { table, solution } = dealerFor(blackHole()).deal(5);
    const rank = (c: string) => 'A23456789TJQK'.indexOf(c.slice(0, -1).replace('10', 'T'));
    const fans = table.tableau.map((f) => [...f]);
    let hole = 0;
    for (const move of solution) {
      if (move.type !== 'move') throw new Error('only moves');
      expect(fans[move.from.index]!.pop()).toBe(move.cards[0]);
      expect([1, 12]).toContain(Math.abs(rank(move.cards[0]!) - hole));
      hole = rank(move.cards[0]!);
    }
    expect(fans.flat()).toEqual([]);
  });
});
