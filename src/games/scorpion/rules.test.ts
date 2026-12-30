import { describe, expect, it } from 'vitest';
import type { Layout } from '../../cards/layout.ts';
import type { Step } from '../../cards/step.ts';
import { scorpion } from './rules.ts';
import { Solver } from '../../search/solve.ts';
import { checkGame } from '../../../test/check-game.ts';

const deal = (seed: number): Layout => scorpion().deal(seed);
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
/** K down to `to` of one suit. */
const run = (suit: string, to = 'A') => RANKS.slice(RANKS.indexOf(to)).reverse().map((r) => r + suit);

describe('scorpion', () => {
  checkGame(scorpion(), [1, 2, 3].map(deal));

  it('solves what it can within a small budget, and proves dead deals dead', () => {
    const solver = new Solver(scorpion());
    let solved = 0;
    let dead = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const r = solver.solve(deal(seed), { maxStates: 10_000 });
      if (r.outcome === 'solved') solved++;
      if (r.outcome === 'unsolvable') dead++;
    }
    expect(solved).toBeGreaterThanOrEqual(5);
    expect(dead).toBeGreaterThanOrEqual(10);
  });

  it('graduates a complete run on its own, and says so in the steps', () => {
    // Three suits home; spades K..2 in column 1, the Ace alone in column 2.
    const layout: Layout = {
      tableau: [run('S', '2'), ['AS'], [], [], [], [], []],
      foundation: [run('H'), run('D'), run('C'), []],
    };
    const res = new Solver(scorpion()).solve(layout);
    expect(res.outcome).toBe('solved');
    expect(res.steps).toEqual([
      { type: 'move', from: { group: 'tableau', index: 1 }, to: { group: 'tableau', index: 0 }, count: 1 },
      { type: 'move', from: { group: 'tableau', index: 0 }, to: { group: 'foundation', index: 3 }, count: 13 },
    ]);
  });

  it('deals the top of the stock to column 1, then 2, then 3', () => {
    const g = scorpion();
    const all: string[] = [];
    for (const s of ['S', 'H', 'D', 'C']) for (const r of RANKS) all.push(r + s);
    const used = new Set(['KS', 'KH', 'KD', 'KC', 'AS', '2S', '3S']);
    const layout: Layout = {
      tableau: [['KS'], ['KH'], ['KD'], ['KC'], all.filter((c) => !used.has(c)), [], []],
      stock: [['AS', '2S', '3S']],
      foundation: [[], [], [], []],
    };
    const s = g.load(layout);
    const buf = new Int32Array(g.maxMoves);
    const n = g.moves(s, buf, 0);
    const dealMove = Array.from(buf.subarray(0, n)).find((m) => {
      const out: Step[] = [];
      g.steps(s, m, out);
      return out[0]!.type === 'deal';
    })!;
    g.play(s, dealMove);
    const dump = g.dump(s).split('\n');
    expect(dump.slice(0, 3)).toEqual(['t1: KS 3S', 't2: KH 2S', 't3: KD AS']);
  });

  it('a won position is solved with no steps', () => {
    const res = new Solver(scorpion()).solve({ foundation: ['S', 'H', 'D', 'C'].map((s) => run(s)) });
    expect(res).toEqual({ outcome: 'solved', states: 0, steps: [] });
  });

  it('rejects a layout that is not one pack', () => {
    expect(() => scorpion().load({ tableau: [['AS', 'AS'], [], [], [], [], [], []] })).toThrow(/expected 1/);
  });
});
