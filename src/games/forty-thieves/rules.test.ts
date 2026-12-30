import { describe, expect, it } from 'vitest';
import { fortyThieves } from './rules.ts';
import { Solver } from '../../search/solve.ts';
import { checkGame } from '../../../test/check-game.ts';

const deal = (seed: number) => fortyThieves().deal(seed);

describe('forty thieves', () => {
  checkGame(fortyThieves(), [1, 2, 3].map(deal));

  it('solves a fair share of deals within a small budget', () => {
    const solver = new Solver(fortyThieves());
    let solved = 0;
    for (let seed = 1; seed <= 40; seed++) if (solver.solve(deal(seed), { maxStates: 30_000 }).outcome === 'solved') solved++;
    expect(solved).toBeGreaterThanOrEqual(6);
  });

  it('proves a lost deal', () => {
    const solver = new Solver(fortyThieves());
    for (const layout of [0x5eed0015, 0x5eed0076, 0x5eed0116].map(deal)) expect(solver.solve(layout, { maxStates: 200_000 }).outcome).toBe('unsolvable');
  });

  it('proves a dead position: every column stuck, and nothing to draw', () => {
    const suit = (s: string, n: number) => ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].slice(0, n).map((r) => r + s);
    const layout = {
      tableau: [['9S', 'KS'], ['9S', 'KS'], ['9H', 'KH'], ['9H', 'KH'], ['9D', 'KD'], ['9D', 'KD'], ['9C', 'KC'], ['9C', 'KC'], ['10S', 'QH', 'JS', 'QC'], ['10S', 'QH', 'JS', 'QC']],
      waste: [['QS', 'QS', 'JH', 'JH', '10H', '10H', 'QD', 'QD', 'JD', 'JD', '10D', '10D', 'JC', 'JC', '10C', '10C']],
      foundation: ['S', 'H', 'D', 'C', 'S', 'H', 'D', 'C'].map((s) => suit(s, 8)),
    };
    expect(new Solver(fortyThieves()).solve(layout).outcome).toBe('unsolvable');
  });

  // Each can only be won by a move or a check that is easy to get wrong. Columns, stock, waste, and cards on each foundation.
  it.each([
    [
      'which copy goes home: the 9C on 9S, not the one in the waste',
      '10C JC JH QC, 10H JH JS KC, 8H 10H JD QS, 8C 10C KH KD, 8H 9H QC KD, KS 9D QH 9H, QH QD KC, 8D 10D 10S, JD JC KH, 9S 9C QD',
      '', '9C 8S', [7, 7, 10, 7, 13, 7, 7, 8],
    ],
    [
      'the stock to an empty column',
      '3S 6D 8C JH KD, 3C 6H 9D JD QH, 6S 7D 7H QC QH, 5C 7S 9S 10H KH, 7H 8D 8S KS KH, KC 4C 4D 9C, 5D 9H 8H 10S, QD JS 5S 10C, 10D 6H 8H 4S,',
      'JH 10H QS 9H 7C JC 6C', '5H', [13, 5, 3, 13, 2, 4, 13, 2],
    ],
    [
      "the stock's top card to an empty column",
      '3D 6S 7H JS KS, 5S 8S 9S 9H 10C, 5S 10S JD QD KD, 2D 6C 9D 9S QC, 7S 7D JH KC, 8S 10D 10S QH, 4S 3S AD 2S, 6S 10H JS 8D, QS JC 5D 7C, KH QS 8H 6D',
      '7S 9C 4D KS 8C', 'AS', [0, 13, 0, 13, 4, 6, 13, 5],
    ],
    [
      'a card with one copy home and one in the stock',
      '5H 7D JH, 10S JD QS, 8S 10C JH, JS KC KH, 8C JC QD, 5H 9H QH, 6H 10H KH, 10H 10D, QC 9C, KS 9H',
      '5D 9D 9S 4H QH 8H 8D KD 7H 6H', '7H 6D 8H', [13, 3, 4, 7, 7, 4, 13, 13],
    ],
    [
      'one that takes a move the brief lists leave out',
      '5D 5H 7C JC, 5C 6D JH KD, 9D 10C 10D KH, 7H 8C 9H 9C, 10S QS KC KD, 8D 9S QC 10D, 8D 8S QH QD, 7D JD JD 8H, 6C KS JS 9D, QH KH JH',
      '', '10H QD 7D 6H', [7, 10, 4, 4, 13, 4, 6, 13],
    ],
    [
      'another',
      '5S 7C 7D JH QH, 4H 9D 9S JC JS, 5D 10H JH QH QS, 6H 7H 8H 8S KH, 5H 8C 10H 10S QD, 10D 10C JS KD KC, 7S 9H 9H QS, 6D 6S 10S JD, 9C 8H QC 9S, KS KH 8D 4D',
      '8S', 'KS', [4, 7, 3, 13, 7, 3, 13, 6],
    ],
  ])('does not miss a win: %s', (_, columns, stock, waste, home) => {
    const names = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
    const cards = (text: string) => text.split(' ').filter(Boolean);
    const layout = {
      tableau: columns.split(',').map(cards),
      stock: [cards(stock)],
      waste: [cards(waste)],
      foundation: home.map((n, i) => names.slice(0, n).map((r) => r + 'SHDC'[i % 4]!)),
    };
    expect(new Solver(fortyThieves()).solve(layout).outcome).toBe('solved');
  });

  it('a won position is solved with no steps', () => {
    const suit = (s: string) => ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].map((r) => r + s);
    const foundation = ['S', 'H', 'D', 'C', 'S', 'H', 'D', 'C'].map(suit);
    const res = new Solver(fortyThieves()).solve({ foundation });
    expect(res).toEqual({ outcome: 'solved', states: 0, steps: [] });
  });

  it('rejects a layout that is not two packs', () => {
    expect(() => fortyThieves().load({ tableau: [['AS'], [], [], [], [], [], [], [], [], []] })).toThrow(/expected 2/);
  });
});
