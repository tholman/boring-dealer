// How long each call of a dealer takes, per game: milliseconds, on deals that
// can be won. The best of three rounds.
import { dealerFor } from '../src/dealer.ts';
import { GAMES } from '../test/games.ts';

declare const performance: { now(): number };
declare const console: { log(...args: unknown[]): void };

const DEALS = 40;

export function timeCalls(only = 'all', ms = 80): void {
  const names = Object.keys(GAMES).filter((name) => only === 'all' || name === only);
  if (names.length === 0) throw new Error(`no game "${only}", only ${Object.keys(GAMES).join(', ')}`);
  console.log(['', 'deal', 'solve', 'hint', 'difficulty', 'odds'].map((text, i) => (i ? text.padStart(11) : text.padEnd(24))).join(''));
  for (const name of names) {
    const dealer = dealerFor(GAMES[name]!());
    const tables = Array.from({ length: DEALS }, (_, i) => dealer.deal(5_000 + i).table);
    const calls = [
      (i: number) => dealer.deal(9_000 + (i % DEALS)),
      (i: number) => dealer.solve(tables[i % DEALS]!),
      (i: number) => dealer.hint(tables[i % DEALS]!),
      (i: number) => dealer.difficulty(tables[i % DEALS]!),
      (i: number) => dealer.odds(tables[i % DEALS]!),
    ];
    const times = calls.map((call) => {
      let best = Infinity;
      for (let round = 0; round < 3; round++) {
        const start = performance.now();
        let n = 0;
        // All the deals, or none of the rounds would compare.
        do for (let i = 0; i < DEALS; i++, n++) call(i);
        while (performance.now() - start < ms);
        best = Math.min(best, (performance.now() - start) / n);
      }
      return best;
    });
    console.log(name.padEnd(24) + times.map((t) => t.toFixed(3).padStart(11)).join(''));
  }
}
