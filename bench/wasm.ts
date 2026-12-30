// Each game's search in WebAssembly against the TypeScript one: the same
// deals, taking turns.
import { BitSearch } from '../src/search/bit-search.ts';
import { Solver } from '../src/search/solve.ts';
import type { Case } from './bench.ts';

declare const performance: { now(): number };
declare const console: { log(...args: unknown[]): void };

export function compareWasm(name: string, { game, maxStates }: Case, deals: number, seconds = 5): void {
  const g = game();
  const sides = [new Solver({ ...g, search: BitSearch }), new Solver(g)];
  const spent = [0, 0];
  const most = [0, 0];
  let n = 0;
  let won = 0;
  let different = 0;
  for (let i = -20; i < deals && spent[0]! + spent[1]! < seconds * 1000; i++) {
    const deal = g.deal(500_000 + i);
    const answers = ['', ''];
    for (const side of i & 1 ? [0, 1] : [1, 0]) {
      const start = performance.now();
      const result = sides[side]!.solve(deal, { maxStates });
      const ms = performance.now() - start;
      answers[side] = JSON.stringify(result);
      if (i < 0) continue; // warming up
      spent[side]! += ms;
      most[side] = Math.max(most[side]!, ms);
      if (side === 1 && result.outcome === 'solved') won++;
    }
    if (answers[0] !== answers[1]) different++;
    if (i >= 0) n++;
  }
  const [ts, wasm] = spent.map((ms) => ms / n);
  console.log(
    `${name.padEnd(24)} ${String(n).padStart(5)} deals  ${((100 * won) / n).toFixed(0).padStart(3)}% won   TypeScript ${ts!.toFixed(3).padStart(8)} ms   WebAssembly ${wasm!.toFixed(3).padStart(8)} ms   x${(ts! / wasm!).toFixed(2)}   slowest ${most[0]!.toFixed(0)} / ${most[1]!.toFixed(0)} ms${different ? `   ${different} DIFFERENT ANSWERS` : ''}`,
  );
}
