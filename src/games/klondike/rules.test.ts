import { describe, expect, it } from 'vitest';
import type { Layout } from '../../cards/layout.ts';
import { klondike } from './rules.ts';
import { Solver } from '../../search/solve.ts';
import { checkGame } from '../../../test/check-game.ts';
import { read, Referee } from '../../../test/referee.ts';

const deal = (seed: number) => klondike({ draw: 1 }).deal(seed);

const options = [
  { name: 'draw 1', game: () => klondike({ draw: 1 }), min: 13 },
  { name: 'draw 3', game: () => klondike({ draw: 3 }), min: 12 },
  { name: 'draw 3 reverse', game: () => klondike({ draw: 3, reverse: true }), min: 12 },
] as const;

for (const o of options) {
  describe(`klondike ${o.name}`, () => {
    checkGame(o.game(), [1, 2, 3, 4].map(deal));

    it('solves most deals within a small budget', () => {
      const solver = new Solver(o.game());
      let solved = 0;
      for (let seed = 1; seed <= 20; seed++) if (solver.solve(deal(seed), { maxStates: 10_000 }).outcome === 'solved') solved++;
      expect(solved).toBeGreaterThanOrEqual(o.min);
    });
  });
}

describe('klondike', () => {
  it('ids name the options', () => {
    expect(klondike({ draw: 1 }).id).toBe('klondike-draw1');
    expect(klondike({ draw: 3 }).id).toBe('klondike-draw3');
    expect(klondike({ draw: 3, reverse: true }).id).toBe('klondike-draw3-reverse');
  });

  it('a won position is solved with no steps', () => {
    const suit = (s: string) => ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].map((r) => r + s);
    const res = new Solver(klondike({ draw: 3 })).solve({ foundation: ['S', 'H', 'D', 'C'].map(suit) });
    expect(res).toEqual({ outcome: 'solved', states: 0, steps: [] });
  });

  // Spades A..K lie in the waste in that order, the stock is empty, the rest is home.
  const names = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const endgame: Layout = {
    waste: [names.map((r) => r + 'S')],
    foundation: [[], ...['H', 'D', 'C'].map((s) => names.map((r) => r + s))],
  };

  it('expands a talon move into a recycle and deals', () => {
    const res = new Solver(klondike({ draw: 1 })).solve(endgame);
    expect(res.outcome).toBe('solved');
    expect(res.steps!.slice(0, 3).map((s) => s.type)).toEqual(['redeal', 'deal', 'move']);
  });

  it('draw 3 gets to the Ace there with red cards taken back', () => {
    const { steps } = new Solver(klondike({ draw: 3 })).solve(endgame);
    const referee = new Referee('klondike-draw3');
    const start = { tableau: Array.from({ length: 7 }, () => []), stock: [[]], ...endgame } as Parameters<typeof read>[0];
    expect(referee.won(steps!.reduce((p, step) => referee.play(p, step), read(start)))).toBe(true);
  });

  it('reverse recycling reaches the Ace that plain draw 3 cannot', () => {
    // Reversed, the list runs K..A, and its last card is the Ace.
    const res = new Solver(klondike({ draw: 3, reverse: true })).solve(endgame);
    expect(res.outcome).toBe('solved');
  });

  it('says lost, some of them before the first move', () => {
    for (const o of options) {
      const solver = new Solver(o.game());
      const lost = (maxStates: number) => Array.from({ length: 100 }, (_, i) => solver.solve(deal(i + 1), { maxStates }).outcome).filter((x) => x === 'unsolvable').length;
      const atOnce = lost(2);
      expect(atOnce, o.name).toBeGreaterThanOrEqual(2);
      if (o.name !== 'draw 3 reverse') expect(lost(10_000), o.name).toBeGreaterThan(atOnce);
    }
  });

  it('a King comes back from the foundation when only that wins', () => {
    // The Queen of hearts lies on the Two, and every black King is home.
    const suit = (s: string) => names.map((r) => r + s);
    const layout: Layout = { tableau: [['~2H', 'QH'], [], [], [], [], [], []], stock: [['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'K'].map((r) => `~${r}H`)], foundation: [suit('S'), ['AH'], suit('D'), suit('C')] };
    const { outcome, steps } = new Solver(klondike({ draw: 1 })).solve(layout);
    expect(outcome).toBe('solved');
    expect(steps![0]).toMatchObject({ type: 'move', from: { group: 'foundation' }, to: { group: 'tableau' } });
  });

  it('rejects a layout that is not one pack, or a column that is not a run', () => {
    expect(() => klondike({ draw: 1 }).load({ tableau: [['AS', 'AS'], [], [], [], [], [], []] })).toThrow(/expected 1/);
    const bad = deal(1);
    const t = bad.tableau!.map((c) => [...c]);
    t[6] = ['10H', '9H', ...t[6]!.slice(2)];
    expect(() => klondike({ draw: 1 }).load({ ...bad, tableau: t })).toThrow();
  });

  it('draw 3 reverse reaches deals plain draw 3 cannot (different recycle order)', () => {
    const plain = new Solver(klondike({ draw: 3 }));
    const rev = new Solver(klondike({ draw: 3, reverse: true }));
    let differ = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const a = plain.solve(deal(seed), { maxStates: 5_000 }).outcome === 'solved';
      const b = rev.solve(deal(seed), { maxStates: 5_000 }).outcome === 'solved';
      if (a !== b) differ++;
    }
    expect(differ).toBeGreaterThan(0);
  });
});

// Found by the fuzz: a later try of the beam came back to the start with its columns in another order.
it('klondike: a line that comes back to where it started still wins', () => {
  const layout: Layout = { tableau: [['~3H', '~10H', '~KH', '8D'], ['~9D', '5H'], ['~4H', '~JC', '~9C', 'KD', 'QS'], ['~6H', '~8H', '9H'], ['~JH', '~JD', 'QD'], ['~5D', '~7D', '~10C', 'KS'], ['~10D', '~6D', '~QC', 'KC', 'QH', 'JS']], stock: [[]], waste: [['7H']], foundation: [['S', 10], ['H', 2], ['D', 4], ['C', 8]].map(([s, n]) => ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10'].slice(0, n as number).map((r) => `${r}${s}`)) };
  const referee = new Referee('klondike-draw1');
  const { steps } = new Solver(klondike({ draw: 1 })).solve(layout, { maxStates: 100_000 });
  let p = referee.settle(read(layout as Parameters<typeof read>[0]));
  for (const step of steps!) p = referee.play(p, step);
  expect(referee.won(p)).toBe(true);
});
