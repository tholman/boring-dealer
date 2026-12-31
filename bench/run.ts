// Benchmarks the dealer in Node, straight from the source:
//   node bench/run.ts [case|all] [deals=100] [maxStates]
//   node bench/run.ts --bits [case|all] [deals=100]   each game against its packed twin
//   node bench/run.ts --wasm [case|all] [deals=2000]  each game in WebAssembly against TypeScript
//   node bench/run.ts --calls [game|all]              every call of a dealer: deal, solve, hint, difficulty, odds
//   node bench/run.ts --parts [name]                  the engine's parts, one at a time
// A case is a file in ./cases (default export: a Case from bench.ts).
import { readdirSync } from 'node:fs';
import { runCase, type Case } from './bench.ts';
import { compareBits } from './bits.ts';
import { timeCalls } from './calls.ts';
import { timeParts } from './parts.ts';
import { compareWasm } from './wasm.ts';

const args = process.argv.slice(2);
const mode = args[0]?.startsWith('--') ? args.shift() : undefined;
if (mode !== undefined && mode !== '--bits' && mode !== '--wasm' && mode !== '--parts' && mode !== '--calls') throw new Error(`no option ${mode}`);

const dir = new URL('./cases/', import.meta.url);
const cases: Record<string, Case> = {};
for (const file of readdirSync(dir).sort()) cases[file.replace('.ts', '')] = (await import(new URL(file, dir).href)).default;

if (mode === '--parts') timeParts(cases, args[0]);
else if (mode === '--calls') timeCalls(args[0]);
else {
  const [only = 'all', deals = mode === '--wasm' ? '2000' : '100', maxStates] = args;
  const names = Object.keys(cases).filter((n) => only === 'all' || n === only);
  if (names.length === 0) throw new Error(`no bench case "${only}"`);
  for (const n of names) {
    if (mode === '--bits') compareBits(n, cases[n]!, Number(deals));
    else if (mode === '--wasm') compareWasm(n, cases[n]!, Number(deals));
    else runCase(n, cases[n]!, Number(deals), maxStates ? Number(maxStates) : undefined);
  }
}
