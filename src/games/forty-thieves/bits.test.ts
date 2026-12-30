import { describe, expect, it } from 'vitest';
import { formatCard } from '../../cards/cards.ts';
import type { Layout } from '../../cards/layout.ts';
import type { Step } from '../../cards/step.ts';
import { fortyThieves, type FortyThievesState } from './rules.ts';
import { Solver } from '../../search/solve.ts';
import { checkBits, plain } from '../../../test/check-bits.ts';
import { crowded } from '../../../test/late.ts';
import { write } from '../../../test/referee.ts';

/** The position as a layout, its columns and foundations turned round by `turn`. */
function toLayout({ cols, stock, stockLen, waste, wasteLen, height, suit }: FortyThievesState, turn: number): Layout {
  const text = (cards: ArrayLike<number>) => Array.from(cards, (c) => formatCard(c));
  return {
    tableau: Array.from({ length: 10 }, (_, i) => {
      const c = (i + turn) % 10;
      return text(Array.from({ length: cols.len[c]! }, (_, k) => cols.at(c, k)));
    }),
    stock: [text(stock.subarray(0, stockLen))],
    waste: [text(waste.subarray(0, wasteLen))],
    foundation: Array.from({ length: 8 }, (_, i) => {
      const f = (i + turn) % 8;
      return text(Array.from({ length: height[f]! }, (_, k) => suit[f]! * 13 + k));
    }),
  };
}

const game = fortyThieves();
const TRAITS: Record<string, (s: FortyThievesState) => boolean> = {
  'half home': (s) => s.homeTotal >= 52,
  'a full foundation': (s) => s.height.includes(13),
  'an empty stock': (s) => s.stockLen === 0,
  'two empty columns': (s) => s.cols.empties() > 1,
};

/** Up to 25 layouts from all along each of the winning lines of the first `deals` deals, and which TRAITS they show between them. */
function alongLines(deals: number, maxStates: number): { layouts: Layout[]; seen: Set<string> } {
  const solver = new Solver(plain(game));
  const layouts: Layout[] = [];
  const seen = new Set<string>();
  const buf = new Int32Array(game.maxMoves);
  for (let seed = 1; seed <= deals; seed++) {
    const deal = game.deal(seed);
    const res = solver.solve(deal, { maxStates });
    if (!res.steps) continue;
    const every = Math.ceil(res.steps.length / 25);
    let next = 0;
    const s = game.load(deal);
    for (let i = 0; i < res.steps.length; ) {
      // The move that makes the next steps, the longest there is.
      let move = -1;
      let taken = 0;
      const n = game.moves(s, buf, 0);
      for (const m of [game.forced?.(s) ?? -1, ...buf.subarray(0, n)]) {
        if (m < 0) continue;
        const steps: Step[] = [];
        game.steps(s, m, steps);
        if (steps.length > taken && JSON.stringify(steps) === JSON.stringify(res.steps.slice(i, i + steps.length))) {
          move = m;
          taken = steps.length;
        }
      }
      if (move < 0) throw new Error(`deal ${seed}: lost the line at step ${i}`);
      game.play(s, move);
      i += taken;
      if (game.won(s)) break;
      for (const [name, has] of Object.entries(TRAITS)) if (has(s)) seen.add(name);
      if (i < next) continue;
      next = i + every;
      layouts.push(toLayout(s, i));
    }
  }
  return { layouts, seen };
}

describe('forty thieves bits', () => {
  checkBits(game, { walks: 300, solves: 100, maxStates: 6_000 });

  // The same from all along winning lines, and with gaps among the foundations.
  const { layouts, seen } = alongLines(30, 6_000);
  it(`has late positions of every kind, ${layouts.length} in all`, () => expect([...seen].sort()).toEqual(Object.keys(TRAITS).sort()));
  checkBits({ ...game, id: 'forty-thieves mid-game' }, { deal: (seed) => layouts[seed % layouts.length]!, walks: Math.min(layouts.length, 300), actions: 120, solves: layouts.length, maxStates: 2_000 });

  const small = crowded(300).map(write);
  describe('crowded', () => checkBits(game, { deal: (seed) => small[seed % small.length]!, walks: 300, actions: 120, solves: 300, maxStates: 2_000 }));

  it('leaves a stock it has no room for to the game', () => {
    const { tableau, stock } = game.deal(1);
    const all = { ...game.deal(1), tableau: tableau!.map((p, i) => (i < 2 ? [] : p)), stock: [[...stock![0]!, ...tableau![0]!, ...tableau![1]!]] };
    expect(game.bits!.load(game.load(all), new Int32Array(game.bits!.words), 0)).toBe(false);
  });
});
