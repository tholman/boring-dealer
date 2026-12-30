import { describe, expect, it } from 'vitest';
import type { Layout } from '../../cards/layout.ts';
import { mulberry32 } from '../../cards/rng.ts';
import { freecell } from './rules.ts';
import { Solver } from '../../search/solve.ts';
import { checkBits, plain } from '../../../test/check-bits.ts';

describe('freecell bits', () => {
  checkBits(freecell(), { solves: 100 });
  checkBits(freecell({ cells: 2 }));
  checkBits(freecell({ cells: 1, columns: 7 }));

  // Small late positions, searched to the end: the counts match only if both see exactly the same positions.
  it('exhausts dead positions in exactly as many positions', () => {
    const rng = mulberry32(11);
    const int = (n: number) => Math.floor(rng() * n);
    let dead = 0;
    for (let t = 0; t < 3000; t++) {
      const cells = int(3);
      const columns = 3 + int(4);
      const home = [13, 13, 13, 13];
      const out: number[] = [];
      for (const left = 10 + int(12); out.length < left; ) {
        const s = int(4);
        if (home[s]! > 0) out.push(s * 13 + --home[s]!);
      }
      const tableau: number[][] = Array.from({ length: columns }, () => []);
      while (out.length) tableau[int(columns)]!.push(out.splice(int(out.length), 1)[0]!);
      const layout: Layout = { tableau, foundation: home.map((n, s) => Array.from({ length: n }, (_, i) => s * 13 + i)) };
      const game = freecell({ cells, columns });
      const want = new Solver(plain(game)).solve(layout, { maxStates: 3000 });
      expect(new Solver(game).solve(layout, { maxStates: 3000 }), JSON.stringify(layout)).toEqual(want);
      if (want.outcome === 'unsolvable') dead++;
    }
    expect(dead).toBeGreaterThan(500);
  });
});
