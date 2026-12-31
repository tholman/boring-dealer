// Checks a game's search in WebAssembly against the TypeScript one: the same
// outcome, the same number of positions and the same moves, over the game's own
// deals and from the middle of games, at several limits.

import { expect, it } from 'vitest';
import { mulberry32 } from '../src/cards/rng.ts';
import type { Game } from '../src/game.ts';
import { BitSearch } from '../src/search/bit-search.ts';
import { usualHow } from '../src/search/how.ts';
import { DEFAULT_MAX_STATES } from '../src/search/solve.ts';
import { Grader } from '../src/grade.ts';

export function checkWasm<S>(game: Game<S>, { deals = 60, grades = 12 } = {}): void {
  const parts = { ...(game.weights && { weights: game.weights }), ...(game.hopeless && { hopeless: game.hopeless }) };
  const how = usualHow(game);
  const out = new Int32Array(game.maxMoves);

  /** A position some moves into a deal, as the solver hands it over: settled, and not won. */
  function position(seed: number, moves: number): S | undefined {
    const rng = mulberry32(seed);
    const s = game.load(game.deal(seed));
    const settle = () => {
      for (let f = game.forced?.(s) ?? -1; f >= 0; f = game.forced!(s)) game.play(s, f);
    };
    settle();
    for (let i = 0; i < moves && !game.won(s); i++) {
      const n = game.moves(s, out, 0);
      if (n === 0) break;
      game.play(s, out[Math.floor(rng() ** 2 * n)]!);
      settle();
    }
    return game.won(s) ? undefined : s;
  }

  for (const way of game.whole?.() === game ? [how, 'depth-first' as const] : [how]) it(`${game.id}, ${way}: WebAssembly gives the TypeScript's answers, move for move`, () => {
    const seen = new Set<string>();
    const fast = new game.search!(game.bits!, game.maxMoves, parts);
    const slow = new BitSearch(game.bits!, game.maxMoves, parts);
    const usual = game.maxStates ?? DEFAULT_MAX_STATES;
    for (const [moves, limit, from] of [[0, usual, 1], [0, 1, 1_000], [0, 60, 2_000], [6, 3_000, 3_000], [25, 3_000, 4_000], [70, 3_000, 5_000]] as const) {
      for (let seed = from; seed < from + deals; seed++) {
        const s = position(seed, moves);
        if (s === undefined) continue;
        const [a, b] = [fast, slow].map((search) => {
          const outcome = search.run(s, limit, way);
          return { outcome, states: search.states, path: outcome === 'solved' ? Array.from(search.path).slice(0, search.length) : [] };
        });
        if (JSON.stringify(a) !== JSON.stringify(b)) expect(a, `seed ${seed}, ${moves} moves in, limit ${limit}\n${game.dump(s)}`).toEqual(b);
        seen.add(b!.outcome);
      }
    }
    expect('plain' in fast && fast.plain, 'it fell back to TypeScript').toBeUndefined();
    expect(seen).toContain('solved');
    expect(seen).toContain('gave-up');
  });

  it(`${game.id}: grades as the TypeScript does`, () => {
    // Any deal will do, won or not: on a small budget, some searches win and some give up.
    const small = { ...game, maxStates: 1_000 };
    const [fast, slow] = [new Grader(small), new Grader({ ...small, search: undefined })];
    for (let seed = 6_000; seed < 6_000 + grades; seed++) {
      const deal = game.deal(seed);
      for (const plays of [40, 3]) expect(fast.odds(deal, plays), `odds of ${seed}`).toBe(slow.odds(deal, plays));
      const grade = slow.rate(deal, { outcome: 'solved', states: 0, steps: [] });
      expect(fast.rate(deal, { outcome: 'solved', states: 0, steps: [] }), `grade of ${seed}`).toEqual(grade);
      expect([fast.level(deal), slow.level(deal)], `level of ${seed}`).toEqual([grade.difficulty, grade.difficulty]);
      for (const level of ['easy', 'medium', 'hard'] as const) expect([fast.is(level, deal), slow.is(level, deal)], `${seed} is ${level}`).toEqual([grade.difficulty === level, grade.difficulty === level]);
    }
  });
}
