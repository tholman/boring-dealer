// How long each call of a dealer takes, per game: milliseconds, on deals that
// can be won. The best of three rounds. `later` is a hint in the middle of a
// game played any old way, and `last` is lastWinnable for all of that game.
import { mulberry32 } from '../src/cards/rng.ts';
import type { Deal } from '../src/cards/layout.ts';
import { dealerFor } from '../src/dealer.ts';
import { GAMES } from '../test/games.ts';
import { Referee, read, write } from '../test/referee.ts';

declare const performance: { now(): number };
declare const console: { log(...args: unknown[]): void };

const DEALS = 40;
/** Games played, for the calls that need one, and how far. */
const PLAYED = 8;
const MOVES = 60;

/** Every table of a game played by picking any legal move. */
function played(name: string, table: Deal, seed: number): Deal[] {
  const referee = new Referee(name);
  const rng = mulberry32(seed);
  const tables = [table];
  for (let p = read(table); tables.length <= MOVES; tables.push(write(p))) {
    const nexts = referee.nexts(p);
    if (nexts.length === 0) break;
    p = nexts[Math.floor(rng() * nexts.length)]!;
  }
  return tables;
}

export function timeCalls(only = 'all', ms = 80): void {
  const names = Object.keys(GAMES).filter((name) => only === 'all' || name === only);
  if (names.length === 0) throw new Error(`no game "${only}", only ${Object.keys(GAMES).join(', ')}`);
  console.log(['', 'deal', 'solve', 'hint', 'difficulty', 'odds', 'easy deal', 'hard deal', 'later', 'last'].map((text, i) => (i ? text.padStart(11) : text.padEnd(24))).join(''));
  for (const name of names) {
    const dealer = dealerFor(GAMES[name]!());
    const tables = Array.from({ length: DEALS }, (_, i) => dealer.deal(5_000 + i).table);
    const games = tables.slice(0, PLAYED).map((table, i) => played(name, table, i));
    const calls: [number, (i: number) => unknown][] = [
      [DEALS, (i) => dealer.deal(9_000 + i)],
      [DEALS, (i) => dealer.solve(tables[i]!)],
      [DEALS, (i) => dealer.hint(tables[i]!)],
      [DEALS, (i) => dealer.difficulty(tables[i]!)],
      [DEALS, (i) => dealer.odds(tables[i]!)],
      [PLAYED, (i) => dealer.deal(9_000 + i, { difficulty: 'easy' })],
      [PLAYED, (i) => dealer.deal(9_000 + i, { difficulty: 'hard' })],
      [PLAYED, (i) => dealer.hint(games[i]![games[i]!.length >> 1]!)],
      [PLAYED, (i) => dealer.lastWinnable(games[i]!)],
    ];
    const times = calls.map(([many, call]) => {
      let best = Infinity;
      for (let round = 0; round < 3; round++) {
        const start = performance.now();
        let n = 0;
        // All of them each time, or the rounds wouldn't compare.
        do for (let i = 0; i < many; i++, n++) call(i);
        while (performance.now() - start < ms);
        best = Math.min(best, (performance.now() - start) / n);
      }
      return best;
    });
    console.log(name.padEnd(24) + times.map((t) => t.toFixed(3).padStart(11)).join(''));
  }
}
