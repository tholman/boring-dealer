// Checks a game's packed twin (src/bits) against the game itself:
//
//   describe('mygame bits', () => checkBits(mygame()));
//
// In lockstep along seeded walks: the same moves in the same order, the same
// forced move, score, dead and won, and two positions share a packed key
// exactly when they share the game's key. Then whole solves, both ways: the
// same outcome, the same number of positions, the same steps.

import { expect, it } from 'vitest';
import type { Layout } from '../src/cards/layout.ts';
import { mulberry32 } from '../src/cards/rng.ts';
import type { Game } from '../src/game.ts';
import { Solver } from '../src/search/solve.ts';

export interface BitsOptions {
  /** Positions to walk and solve from, instead of the game's own deals. */
  deal?: (seed: number) => Layout;
  walks?: number;
  actions?: number;
  solves?: number;
  maxStates?: number;
  /** More positions to solve both ways, on top of the game's own deals. */
  layouts?: Layout[];
}

/** Quicker than expect(), which is only asked once they differ. */
const same = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** The game without its packed twin. */
export const plain = <S>(game: Game<S>): Game<S> => ({ ...game, bits: undefined });

export function checkBits<S>(game: Game<S>, options: BitsOptions = {}): void {
  const { walks = 40, actions = 300, solves = 60, maxStates = 3_000, layouts = [], deal = game.deal } = options;
  const b = game.bits!;

  it(`${game.id} bits: plays in lockstep with the game`, () => {
    const likes = Int32Array.of(3, -50, 700, 11_000, -5, 60, -900, 20_000, 7, -80, 1_300);
    const outA = new Int32Array(game.maxMoves);
    const outB = new Int32Array(game.maxMoves);
    const hash = { lo: 0, hi: 0 };
    const key = new Int32Array(b.keyWords);
    for (let w = 0; w < walks; w++) {
      const rng = mulberry32(w * 7919 + 1);
      const s = game.load(deal(w));
      const p = new Int32Array(b.words * (actions + 2));
      expect(b.load(s, p, 0)).toBe(true);
      const byHash = new Map<string, string>();
      const byKey = new Map<string, string>();
      const tokens: number[] = [];
      let q = 0;
      for (let a = 0; a < actions; a++) {
        const n = game.moves(s, outA, 0);
        const forced = game.forced?.(s) ?? -1;
        game.hash(s, hash);
        b.key(p, q, key, 0);
        const before = p.slice(q, q + b.words);
        const got = {
          moves: Array.from(outB.subarray(0, b.moves(p, q, outB, 0))),
          forced: b.forced?.(p, q) ?? -1,
          score: b.score?.(p, q),
          mood: b.mood?.(p, q, likes),
          dead: b.dead?.(p, q) ?? false,
          won: b.won(p, q),
          blurs: b.blurs?.(p, q) ?? false,
        };
        const want = { moves: Array.from(outA.subarray(0, n)), forced, score: game.score?.(s), mood: game.mood?.(s, likes), dead: game.dead?.(s) ?? false, won: game.won(s), blurs: game.blurs?.(s) ?? false };
        const agree = same(got.moves, want.moves) && got.forced === want.forced && got.score === want.score && got.mood === want.mood && got.dead === want.dead && got.won === want.won && got.blurs === want.blurs;
        if (!agree) expect(got, `walk ${w} action ${a}\n${game.dump(s)}`).toEqual(want);
        if (!same(p.subarray(q, q + b.words), before)) throw new Error(`walk ${w} action ${a}: reading changed the position`);
        if (game.weights?.brief) {
          const few = Array.from(outA.subarray(0, game.moves(s, outA, 0, true)));
          const packed = outB.subarray(0, b.moves(p, q, outB, 0, true));
          if (!same(packed, few)) expect(Array.from(packed), `walk ${w} action ${a}, brief`).toEqual(few);
          if (!same(few, want.moves.filter((m) => few.includes(m)))) throw new Error(`walk ${w} action ${a}: the brief moves are in another order`);
        }
        const h = `${hash.lo},${hash.hi}`;
        const k = key.join();
        if ((byHash.get(h) ?? k) !== k || (byKey.get(k) ?? h) !== h) throw new Error(`walk ${w} action ${a}: keys disagree\n${game.dump(s)}`);
        byHash.set(h, k);
        byKey.set(k, h);
        const choices = forced >= 0 ? [forced, ...want.moves] : want.moves;
        if (choices.length > 0 && (tokens.length === 0 || rng() < 0.75)) {
          // Lean to the front of the list, as a search does: deeper games.
          const m = choices[Math.floor(rng() ** 2 * choices.length)]!;
          p.copyWithin(q + b.words, q, q + b.words);
          q += b.words;
          b.play(p, q, m);
          tokens.push(game.play(s, m));
        } else if (tokens.length > 0) {
          game.undo(s, tokens.pop()!);
          q -= b.words;
        } else break;
      }
    }
  });

  it(`${game.id} bits: solves exactly as the game does`, () => {
    const fast = new Solver(game);
    const slow = new Solver(plain(game));
    const all: Layout[] = [...layouts, ...Array.from({ length: solves }, (_, i) => deal(5000 + i))];
    all.forEach((layout, i) => {
      expect(fast.solve(layout, { maxStates }), `layout ${i}`).toEqual(slow.solve(layout, { maxStates }));
    });
  });
}
