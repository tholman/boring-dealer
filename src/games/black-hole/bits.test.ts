import { describe, expect, it } from 'vitest';
import { formatCard, RANK } from '../../cards/cards.ts';
import { pack } from '../../cards/deck.ts';
import type { Layout } from '../../cards/layout.ts';
import { mulberry32 } from '../../cards/rng.ts';
import { SIGN } from './bits.ts';
import { blackHole } from './rules.ts';
import { checkBits } from '../../../test/check-bits.ts';

/** A deal picked up part way through. */
function midDeal(seed: number): Layout {
  const game = blackHole();
  const rng = mulberry32(seed);
  const s = game.load(game.deal(seed));
  const out = new Int32Array(game.maxMoves);
  for (let i = 0; i < 3 + (seed % 40); i++) {
    const count = game.moves(s, out, 0);
    if (count === 0) break;
    game.play(s, out[Math.floor(rng() * count)]!);
  }
  const fans = Array.from({ length: 17 }, (_, c) => Array.from({ length: s.cols.len[c]! }, (_, i) => s.cols.at(c, i)));
  // The hole's top is any card gone of the right rank.
  const gone = pack().filter((c) => !fans.some((f) => f.includes(c)));
  gone.push(...gone.splice(gone.findIndex((c) => RANK[c] === s.rank), 1));
  const text = (piles: number[][]) => piles.map((p) => p.map((c) => formatCard(c)));
  return { tableau: text(fans), foundation: text([gone]) };
}

describe('black hole bits', () => {
  checkBits(blackHole(), { walks: 300, solves: 60, maxStates: 5_000 });
  describe('from mid-game', () => checkBits(blackHole(), { deal: midDeal, walks: 300, solves: 300, maxStates: 2_000 }));

  it('SIGN: the steps of any walk round the ranks are the ones it works out', () => {
    const rng = mulberry32(9);
    for (let walk = 0; walk < 300; walk++) {
      const start = Math.floor(rng() * 13);
      const taken = new Array<number>(13).fill(0); // step j: between ranks j and j + 1
      const left = new Array<number>(14).fill(0);
      let at = start;
      for (let i = 1 + Math.floor(rng() * 40); i > 0; i--) {
        const up = rng() < 0.5;
        taken[up ? (at + 1) % 13 : at]!++;
        at = (at + (up ? 1 : 12)) % 13;
        left[at + 1]!++;
      }
      let steps = 0;
      for (let r = 1; r <= 13; r++) steps += r & 1 ? left[r]! : -left[r]!;
      for (let j = 0; j < 13; j++) {
        if (j > 0) steps = 2 * left[j]! - steps;
        const half = (r: number) => ((SIGN[j]! >> r) & 1 ? -1 : 1);
        expect(steps + (half(start) - half(at)) / 2).toBe(taken[j]);
      }
    }
  });
});
