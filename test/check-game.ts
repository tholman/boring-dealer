// Checks every game must pass, whatever its rules. Wire a game in with:
//
//   describe('mygame conformance', () => checkGame(mygame()));
//
// It explores the game's own deals of seeds 1-4 unless given layouts.
//
// What it proves: deal() is a pure function of the seed and every deal loads,
// play/undo are exact inverses in any LIFO order (the search explores like
// that), moves/hash/steps/forced/dead/score/won never change the state, moves
// stay within maxMoves, solving is deterministic, and dead() never says no to
// a position on the way to a win. What it can't:
// that the rules are the right rules. A host app proves that by replaying
// solutions through its own engine (card.toys does, per variant).

import { expect, it } from 'vitest';
import type { Hash64 } from '../src/math/hash.ts';
import type { Layout } from '../src/cards/layout.ts';
import { mulberry32 } from '../src/cards/rng.ts';
import type { Step } from '../src/cards/step.ts';
import type { Game } from '../src/game.ts';
import { Solver } from '../src/search/solve.ts';
import { lines } from './lines.ts';

export interface ConformanceOptions {
  /** Random explorations per layout. */
  walks?: number;
  /** Actions (play or undo) per exploration. */
  actions?: number;
  /** Budget for the determinism solves. */
  maxStates?: number;
  /** Where dead()'s wins come from: how many deals, the budget for each, and a game that wins the same way but quicker. */
  wins?: { deals: number; maxStates: number; by?: Game<any> };
}

interface Snapshot {
  dump: string;
  lo: number;
  hi: number;
}

/** Quicker than expect(), which is only asked once they differ. */
const alike = (a: Snapshot, b: Snapshot): boolean => a.dump === b.dump && a.lo === b.lo && a.hi === b.hi;

export function checkGame<S>(
  game: Game<S>,
  layouts: Layout[] = [1, 2, 3, 4].map((seed) => game.deal(seed)),
  options: ConformanceOptions = {},
): void {
  const walks = options.walks ?? 6;
  const actions = options.actions ?? 400;
  const maxStates = options.maxStates ?? 2_000;
  const key: Hash64 = { lo: 0, hi: 1 };
  const buf = new Int32Array(game.maxMoves);

  const snap = (s: S): Snapshot => {
    game.hash(s, key);
    return { dump: game.dump(s), lo: key.lo, hi: key.hi };
  };

  /** Every read-only method leaves the state exactly as it was. */
  function checkReadOnly(s: S, where: string) {
    const before = snap(s);
    const n = game.moves(s, buf, 0);
    if (n > game.maxMoves) throw new Error(`${where}: ${n} moves, more than maxMoves`);
    const first = Array.from(buf.subarray(0, n));
    if (game.moves(s, buf, 0) !== n || first.some((m, i) => m !== buf[i])) expect(Array.from(buf.subarray(0, n)), `${where}: moves() deterministic`).toEqual(first);
    const out: Step[] = [];
    for (const m of first) game.steps(s, m, out);
    game.forced?.(s);
    game.dead?.(s);
    game.score?.(s);
    game.won(s);
    const after = snap(s);
    if (!alike(after, before)) expect(after, `${where}: read-only methods changed the state`).toEqual(before);
    if (after.hi === 0) throw new Error(`${where}: hash hi must not be 0`);
    return first;
  }

  it(`${game.id}: deals one seed one way, a new deal per seed, each one loads`, () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 30; seed++) {
      const deal = game.deal(seed);
      expect(game.deal(seed), `seed ${seed} dealt twice`).toEqual(deal);
      seen.add(JSON.stringify(deal));
      game.load(deal);
    }
    expect(seen.size, 'distinct deals').toBe(30);
  });

  it(`${game.id}: play/undo are exact inverses in any LIFO order`, () => {
    layouts.forEach((layout, li) => {
      for (let w = 0; w < walks; w++) {
        const rng = mulberry32(li * 7919 + w);
        const s = game.load(layout);
        const stack: { token: number; before: Snapshot }[] = [];
        for (let a = 0; a < actions; a++) {
          const where = `layout ${li} walk ${w} action ${a}`;
          const forced = game.forced?.(s) ?? -1;
          const moves = checkReadOnly(s, where);
          const goDeeper = stack.length === 0 || rng() < 0.7;
          const choices = forced >= 0 ? [forced, ...moves] : moves;
          if (goDeeper && choices.length > 0) {
            const m = choices[Math.floor(rng() * choices.length)]!;
            const before = snap(s);
            stack.push({ token: game.play(s, m), before });
          } else if (stack.length > 0) {
            const { token, before } = stack.pop()!;
            game.undo(s, token);
            const after = snap(s);
            if (!alike(after, before)) expect(after, `${where}: undo didn't restore the state`).toEqual(before);
          }
        }
        while (stack.length > 0) {
          const { token, before } = stack.pop()!;
          game.undo(s, token);
          expect(snap(s), `layout ${li} walk ${w}: final unwind`).toEqual(before);
        }
        expect(snap(s).dump, 'back at the start').toBe(game.dump(game.load(layout)));
      }
    });
  });

  it(`${game.id}: solving is deterministic`, () => {
    const a = new Solver(game);
    const b = new Solver(game);
    for (const layout of layouts) {
      const first = a.solve(layout, { maxStates });
      expect(a.solve(layout, { maxStates }), 'same solver, again').toEqual(first);
      expect(b.solve(layout, { maxStates }), 'another solver').toEqual(first);
      expect(first.states).toBeLessThanOrEqual(maxStates);
    }
  });

  if (!game.dead) return; // nothing more to check
  it(`${game.id}: dead() never gives up on the way to a win`, () => {
    const { deals, maxStates, by } = options.wins ?? { deals: 40, maxStates: 4_000 };
    const { wrong } = lines(game);
    const { win } = lines(by ?? game);
    let wins = 0;
    for (let seed = 7000; seed < 7000 + deals; seed++) {
      const layout = game.deal(seed);
      const moves = win(layout, maxStates);
      if (!moves) continue;
      wins++;
      expect(wrong(layout, moves), `seed ${seed}`).toBeUndefined();
    }
    expect(wins).toBeGreaterThan(0);
  });
}
