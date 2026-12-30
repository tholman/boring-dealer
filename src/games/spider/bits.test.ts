import { describe, expect, it } from 'vitest';
import { RANK, SUIT, formatCard } from '../../cards/cards.ts';
import type { Layout } from '../../cards/layout.ts';
import type { Step } from '../../cards/step.ts';
import type { Game } from '../../game.ts';
import { spider, type SpiderState } from './rules.ts';
import { Solver } from '../../search/solve.ts';
import { checkBits } from '../../../test/check-bits.ts';

/** The position as a layout, its columns turned round by `turn`. */
function toLayout(suits: 1 | 2 | 4, { cols, stock, stockLen }: SpiderState, turn: number): Layout {
  const copies = new Array<number>(4).fill(0); // runs still in play, by suit: count the Aces
  const see = (c: number) => void (RANK[c] === 1 && copies[SUIT[c]!]!++);
  const tableau = Array.from({ length: 10 }, (_, i) => {
    const c = (i + turn) % 10;
    return Array.from({ length: cols.len[c]! }, (_, k) => {
      see(cols.at(c, k));
      return formatCard(cols.at(c, k), k >= cols.down[c]!);
    });
  });
  const left = Array.from(stock.subarray(0, stockLen));
  left.forEach(see);
  const foundation: string[][] = [];
  for (let suit = 0; suit < suits; suit++) {
    for (let i = copies[suit]!; i < 8 / suits; i++) foundation.push(Array.from({ length: 13 }, (_, k) => formatCard(suit * 13 + 12 - k)));
  }
  return { tableau, stock: [left.map((c) => formatCard(c, false))], foundation };
}

const TRAITS: Record<string, (s: SpiderState) => boolean> = {
  'a run home': (s) => s.home >= 1,
  'four runs home': (s) => s.home >= 4,
  'an empty stock': (s) => s.stockLen === 0,
  'an empty column': (s) => s.cols.empties() > 0,
};

/** Up to 25 layouts from all along each of the winning lines of the first `deals` deals, and which TRAITS they show between them. */
function alongLines(game: Game<SpiderState>, suits: 1 | 2 | 4, deals: number, maxStates: number): { layouts: Layout[]; seen: Set<string> } {
  const solver = new Solver(game);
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
      layouts.push(toLayout(suits, s, i));
    }
  }
  return { layouts, seen };
}

describe.each([1, 2, 4] as const)('spider %i suit bits', (suits) => {
  const game = spider({ suits });
  checkBits(game, suits === 4 ? { walks: 150, solves: 60 } : { walks: 150, solves: 150, maxStates: suits === 1 ? 4_000 : 6_000 });

  // The same from all along winning lines: runs gone home, few deals left.
  const { layouts, seen } = alongLines(game, suits, 12, suits === 4 ? 200_000 : 12_000);
  it(`has late positions of every kind, ${layouts.length} in all`, () => expect([...seen].sort()).toEqual(Object.keys(TRAITS).sort()));
  checkBits({ ...game, id: `${game.id} mid-game` }, { deal: (seed) => layouts[seed % layouts.length]!, walks: Math.min(layouts.length, 300), actions: 120, solves: layouts.length, maxStates: 2_000 });

  const proofs = spider({ suits, proofs: true });
  checkBits(proofs, { walks: 100, solves: 40, maxStates: 3_000 });
  checkBits({ ...proofs, id: `${proofs.id} mid-game` }, { deal: (seed) => layouts[seed % layouts.length]!, walks: Math.min(layouts.length, 150), actions: 120, solves: Math.min(layouts.length, 100), maxStates: 2_000 });
});
