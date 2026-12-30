import { describe, expect, it } from 'vitest';
import type { Layout } from '../../cards/layout.ts';
import { Solver } from '../../search/solve.ts';
import { yukon } from './rules.ts';
import { checkGame } from '../../../test/check-game.ts';
import { read, Referee } from '../../../test/referee.ts';

const deal = (seed: number): Layout => yukon().deal(seed);

describe('yukon', () => {
  checkGame(yukon(), [1, 2, 3].map(deal));
  describe('with proofs', () => checkGame(yukon({ proofs: true }), [1, 2, 3].map(deal)));

  it('solves most deals within a small budget', () => {
    const solver = new Solver(yukon());
    let solved = 0;
    for (let seed = 1; seed <= 30; seed++) if (solver.solve(deal(seed), { maxStates: 5_000 }).outcome === 'solved') solved++;
    expect(solved).toBeGreaterThanOrEqual(22);
  });

  it('offers a card onto a one-higher card of the other colour', () => {
    // t1: ~2S 9H 3C; t2: 4D. 3C goes onto 4D; 9H (with 3C) needs a black ten, none is showing.
    const rest = (used: string[]) => {
      const all: string[] = [];
      for (const s of ['S', 'H', 'D', 'C']) for (const r of ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']) all.push(r + s);
      return all.filter((c) => !used.includes(c));
    };
    const used = ['2S', '9H', '3C', '4D'];
    const layout: Layout = {
      tableau: [['~2S', '9H', '3C'], ['4D'], rest(used), [], [], [], []],
    };
    const game = yukon();
    const s = game.load(layout);
    const buf = new Int32Array(game.maxMoves);
    const n = game.moves(s, buf, 0);
    const steps: unknown[] = [];
    for (let i = 0; i < n; i++) {
      const out: import('../../cards/step.ts').Step[] = [];
      game.steps(s, buf[i]!, out);
      steps.push(...out);
    }
    expect(steps).toContainEqual({ type: 'move', from: { group: 'tableau', index: 0 }, to: { group: 'tableau', index: 1 }, count: 1 });
  });

  it('proves a deal lost, and without proofs only at a glance or as hopeless', () => {
    const lost = new Solver(yukon({ proofs: true }));
    const usual = new Solver(yukon());
    const game = yukon();
    let proved = 0;
    let searched = 0;
    for (let seed = 0x5eed0000; seed < 0x5eed0000 + 200; seed++) {
      const { outcome, states } = lost.solve(deal(seed), { maxStates: 5_000 });
      const quick = usual.solve(deal(seed), { maxStates: 5_000 }).outcome;
      const glance = outcome === 'unsolvable' && states === 1;
      expect(quick === 'unsolvable', `seed ${seed}`).toBe(quick !== 'solved' && (glance || game.hopeless!(game.load(deal(seed)))));
      if (quick === 'unsolvable') expect(outcome, `seed ${seed}`).not.toBe('solved');
      if (outcome !== 'unsolvable') continue;
      expect(quick, `seed ${seed}`).not.toBe('solved');
      proved++;
      if (states > 1) searched++;
    }
    expect(proved).toBeGreaterThanOrEqual(10);
    expect(searched).toBeGreaterThanOrEqual(3);
  });

  // Won only by splitting a sequence when the card under the split can't go home.
  it.each([
    // To take in the other card of its rank and colour.
    ['KS', '~10C ~9H ~KD ~QH ~KC ~QD QC JH 8H', '~KH JD JC 10H QS'],
    ['~9S ~KC ~QS ~QC KS', '~10C ~JD ~KD ~JH JS QD QH JC', '~10D ~KH 10S'],
    // To go onto what was above it.
    ['~JD ~KH ~JH 10H QD JC KS 10C 9H', '~9C ~8H ~KD ~QC ~KC QH 7H'],
    ['~10H ~KC ~JS ~QS ~QC 10D', '~8S ~KD ~9C QH KH JC QD', '~9S 8D 10C 9D 8C JH 10S', '~JD KS'],
  ])('with proofs, splits what it must: %s', (...columns) => {
    const tableau = Array.from({ length: 7 }, (_, c) => columns[c]?.split(' ') ?? []);
    const out = tableau.flat().map((c) => c.replace('~', ''));
    const foundation = ['S', 'H', 'D', 'C'].map((s) => ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].map((r) => r + s).filter((c) => !out.includes(c)));
    const { outcome, steps } = new Solver(yukon({ proofs: true })).solve({ tableau, foundation });
    expect(outcome).toBe('solved');
    const referee = new Referee('yukon');
    const end = steps!.reduce((p, step) => referee.play(p, step), read({ tableau, foundation }));
    expect(referee.won(end)).toBe(true);
  });

  it('a won position is solved with no steps', () => {
    const suit = (s: string) => ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].map((r) => r + s);
    const res = new Solver(yukon()).solve({ foundation: ['S', 'H', 'D', 'C'].map(suit) });
    expect(res).toEqual({ outcome: 'solved', states: 0, steps: [] });
  });

  it('rejects a layout that is not one pack, or a face-down card above a face-up one', () => {
    expect(() => yukon().load({ tableau: [['AS', 'AS'], [], [], [], [], [], []] })).toThrow(/expected 1/);
    const full = deal(1);
    const bad = { ...full, tableau: full.tableau!.map((c, i) => (i === 2 ? [...c.slice(0, -1), '~' + String(c.at(-1))] : c)) } as Layout;
    expect(() => yukon().load(bad)).toThrow(/face-down/);
  });
});
