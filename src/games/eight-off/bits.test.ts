import { describe, expect, it } from 'vitest';
import type { Layout } from '../../cards/layout.ts';
import { mulberry32 } from '../../cards/rng.ts';
import { Solver } from '../../search/solve.ts';
import { checkBits, plain } from '../../../test/check-bits.ts';
import { buried } from '../../../test/late.ts';
import { write } from '../../../test/referee.ts';
import { eightOff } from './rules.ts';

/** Some cards left, in all the cells but one or none and in six columns or more. */
function late(seed: number): Layout {
  const rng = mulberry32(seed);
  const int = (n: number) => Math.floor(rng() * n);
  const home = [13, 13, 13, 13];
  const out: number[] = [];
  for (const left = 20 + int(28); out.length < left; ) {
    const s = int(4);
    if (home[s]! > 0) out.push(s * 13 + --home[s]!);
  }
  const take = () => out.splice(int(out.length), 1)[0]!;
  const used = 8 - (int(3) >> 1);
  const cell = Array.from({ length: 8 }, (_, i) => (i < used ? [take()] : []));
  const columns = 6 + int(3);
  const tableau = Array.from({ length: 8 }, (_, i) => (i < columns ? [take()] : []));
  while (out.length) tableau[int(columns)]!.push(take());
  return { tableau, cell, foundation: home.map((n, s) => Array.from({ length: n }, (_, i) => s * 13 + i)) };
}

describe('eight off bits', () => {
  checkBits(eightOff(), { solves: 100 });
  describe('late', () => checkBits(eightOff(), { deal: late, solves: 200 }));

  // Searched to the end, the counts match only if both see exactly the same positions.
  it('exhausts dead positions in exactly as many positions', () => {
    const game = eightOff();
    const [fast, slow] = [new Solver(game), new Solver(plain(game))];
    let dead = 0;
    for (const p of buried(1000, 1000)) {
      const want = slow.solve(write(p), { maxStates: 3000 });
      expect(fast.solve(write(p), { maxStates: 3000 }), JSON.stringify(write(p))).toEqual(want);
      if (want.outcome === 'unsolvable') dead++;
    }
    expect(dead).toBeGreaterThan(200);
  });
});
