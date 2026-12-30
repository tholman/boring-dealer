// Locks every game's exact behaviour. Per game, one digest covers its deals, a
// seeded walk through play (at every position: each candidate move as public
// steps, in order; forced, score, dead and won; which positions share a key)
// and solves at the production budget (outcome, positions, the winning line).
// Move and key encodings are free to change; what a game does is not. A
// changed digest is a behaviour change, and with it every daily pick may
// move: update one only on purpose.
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/cards/rng.ts';
import type { Step } from '../src/cards/step.ts';
import type { Game } from '../src/game.ts';
import { acesUp } from '../src/games/aces-up/rules.ts';
import { blackHole } from '../src/games/black-hole/rules.ts';
import { canfield } from '../src/games/canfield/rules.ts';
import { eightOff } from '../src/games/eight-off/rules.ts';
import { fortyThieves } from '../src/games/forty-thieves/rules.ts';
import { freecell } from '../src/games/freecell/rules.ts';
import { golf } from '../src/games/golf/rules.ts';
import { klondike } from '../src/games/klondike/rules.ts';
import { monteCarlo } from '../src/games/monte-carlo/rules.ts';
import { pyramid } from '../src/games/pyramid/rules.ts';
import { scorpion } from '../src/games/scorpion/rules.ts';
import { spider } from '../src/games/spider/rules.ts';
import { tripeaks } from '../src/games/tripeaks/rules.ts';
import { yukon } from '../src/games/yukon/rules.ts';
import { Solver } from '../src/search/solve.ts';

interface Case {
  game: () => Game;
  maxStates: number;
  solves: number;
  digest: string;
}

const CASES: Record<string, Case> = {
  freecell: { game: () => freecell(), maxStates: 20_000, solves: 10, digest: '19a3d4d3' },
  'eight-off': { game: () => eightOff(), maxStates: 20_000, solves: 10, digest: '97a7a8b1' },
  'klondike-draw1': { game: () => klondike({ draw: 1 }), maxStates: 20_000, solves: 10, digest: '72c9c952' },
  'klondike-draw3': { game: () => klondike({ draw: 3 }), maxStates: 20_000, solves: 10, digest: '8f6b5a7b' },
  'klondike-draw3-reverse': { game: () => klondike({ draw: 3, reverse: true }), maxStates: 20_000, solves: 10, digest: '51711e40' },
  'spider-1': { game: () => spider({ suits: 1 }), maxStates: 40_000, solves: 10, digest: '4fbd13f1' },
  'spider-2': { game: () => spider({ suits: 2 }), maxStates: 24_000, solves: 10, digest: '354d2c6d' },
  'spider-4': { game: () => spider({ suits: 4 }), maxStates: 200_000, solves: 2, digest: 'fa3340db' },
  yukon: { game: () => yukon(), maxStates: 12_000, solves: 10, digest: 'c9d7dd73' },
  canfield: { game: () => canfield(), maxStates: 20_000, solves: 10, digest: '227af3c5' },
  scorpion: { game: () => scorpion(), maxStates: 10_000, solves: 10, digest: '8ab8b447' },
  'forty-thieves': { game: () => fortyThieves(), maxStates: 30_000, solves: 10, digest: 'da8f37ef' },
  tripeaks: { game: () => tripeaks(), maxStates: 30_000, solves: 10, digest: '1eeb5f2e' },
  pyramid: { game: () => pyramid(), maxStates: 2_000, solves: 10, digest: '58c0610a' },
  'monte-carlo': { game: () => monteCarlo(), maxStates: 20_000, solves: 10, digest: 'da310263' },
  golf: { game: () => golf(), maxStates: 100_000, solves: 10, digest: '7d7d09eb' },
  'aces-up': { game: () => acesUp(), maxStates: 10_000, solves: 10, digest: '8972d62f' },
  'black-hole': { game: () => blackHole(), maxStates: 50_000, solves: 10, digest: '6ee74579' },
  'aces-up-complete': { game: () => acesUp({ proofs: true }), maxStates: 10_000, solves: 10, digest: '720a5cc0' },
  'yukon-complete': { game: () => yukon({ proofs: true }), maxStates: 10_000, solves: 10, digest: '71b3bf82' },
  'spider-1-complete': { game: () => spider({ suits: 1, proofs: true }), maxStates: 10_000, solves: 5, digest: '4817011a' },
  'spider-2-complete': { game: () => spider({ suits: 2, proofs: true }), maxStates: 10_000, solves: 5, digest: 'add232c1' },
  'spider-4-complete': { game: () => spider({ suits: 4, proofs: true }), maxStates: 10_000, solves: 5, digest: '4144b6b5' },
};

/** FNV-1a over the text's UTF-16 units, as 8 hex digits. */
function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Everything a game does along a seeded walk from its deal of `seed`. */
function walk(game: Game, seed: number, length: number): string {
  const rng = mulberry32(seed * 7919);
  const s = game.load(game.deal(seed));
  const buf = new Int32Array(game.maxMoves);
  const key = { lo: 0, hi: 1 };
  const keyIds = new Map<string, number>(); // keys by first sighting, so only which positions share one counts
  const stack: number[] = [];
  const lines: string[] = [JSON.stringify(game.deal(seed))];
  const steps = (m: number) => {
    const out: Step[] = [];
    game.steps(s, m, out);
    return JSON.stringify(out);
  };
  for (let a = 0; a < length; a++) {
    const n = game.moves(s, buf, 0);
    const moves = Array.from(buf.subarray(0, n));
    const forced = game.forced?.(s) ?? -1;
    game.hash(s, key);
    const k = `${key.lo},${key.hi}`;
    if (!keyIds.has(k)) keyIds.set(k, keyIds.size);
    lines.push(
      `${moves.map(steps).join(' ')} | ${forced < 0 ? '-' : steps(forced)} | ${game.score?.(s) ?? '-'} | ${game.dead?.(s) ?? '-'} | ${game.won(s)} | ${keyIds.get(k)}`,
    );
    const choices = forced >= 0 ? [forced, ...moves] : moves;
    if (choices.length > 0 && (stack.length === 0 || rng() < 0.75)) {
      stack.push(game.play(s, choices[Math.floor(rng() * choices.length)]!));
    } else if (stack.length > 0) {
      game.undo(s, stack.pop()!);
    } else break;
  }
  return lines.join('\n');
}

function digest(c: Case): string {
  const game = c.game();
  const parts: string[] = [];
  for (let seed = 1; seed <= 3; seed++) parts.push(walk(game, seed, 300));
  const solver = new Solver(game);
  for (let seed = 1; seed <= c.solves; seed++) {
    const r = solver.solve(game.deal(seed), { maxStates: c.maxStates });
    parts.push(`${r.outcome} ${r.states} ${JSON.stringify(r.steps ?? [])}`);
  }
  return fnv(parts.join('\n'));
}

describe('golden', () => {
  it.each(Object.keys(CASES))('%s behaves exactly as locked', (name) => {
    const c = CASES[name]!;
    expect(digest(c)).toBe(c.digest);
  });
});
