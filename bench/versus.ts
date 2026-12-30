// This version of the dealer against another: is a change really faster?
//   node bench/versus.ts <git ref | folder> [case,case,...] [seconds=60]
// Each run is its own process, taking turns, so neither side gets a warmer or
// luckier start (in one process, whichever goes second looks about 5% faster).
// This version runs twice a round: how far those two differ is the noise, and
// a smaller change than that is no change.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const here = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);

if (args[0] === '--one') {
  // One process: milliseconds per deal, best of three rounds, for each case.
  const [, root, names, budget] = args as [string, string, string, string];
  const { Solver } = await import(join(root, 'src/search/solve.ts'));
  const out: Record<string, { ms: number; answers: string }> = {};
  for (const name of names.split(',')) {
    const c = (await import(join(root, 'bench/cases', `${name}.ts`))).default;
    const game = c.game();
    const solver = new Solver(game);
    const solve = (seed: number) => solver.solve(game.deal(seed), { maxStates: c.maxStates });
    let best = Infinity;
    let answers = '';
    const deals = Number(budget.split(',')[names.split(',').indexOf(name)]);
    for (let round = 0; round < 3; round++) {
      answers = '';
      const t0 = performance.now();
      for (let seed = 1; seed <= deals; seed++) {
        const r = solve(seed);
        answers += r.outcome[0] + r.states + ',';
      }
      best = Math.min(best, performance.now() - t0);
    }
    out[name] = { ms: best / deals, answers };
  }
  console.log(JSON.stringify(out));
} else {
  const [other, only, seconds = '60'] = args;
  if (!other) throw new Error('compare with what? a git ref or a folder');
  let root = other;
  if (!statSync(other, { throwIfNoEntry: false })?.isDirectory()) {
    root = mkdtempSync(join(tmpdir(), 'dealer-versus-'));
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: here, encoding: 'utf8' }).trim();
    const prefix = execFileSync('git', ['rev-parse', '--show-prefix'], { cwd: here, encoding: 'utf8' }).trim(); // where the dealer sits in its repo, if not at the top
    const tar = execFileSync('git', ['archive', other, ...(prefix ? [prefix] : [])], { cwd: top, maxBuffer: 1 << 28 });
    execFileSync('tar', ['-x', '-C', root], { input: tar });
    root = join(root, prefix);
  }
  root = resolve(root);
  // Both sides solve the same cases: this version's, unless the other keeps its games elsewhere.
  const copy = mkdtempSync(join(tmpdir(), 'dealer-versus-'));
  cpSync(root, copy, { recursive: true });
  if (existsSync(join(copy, 'src/games/golf/rules.ts'))) cpSync(join(here, 'bench/cases'), join(copy, 'bench/cases'), { recursive: true });

  const names = only ? only.split(',') : readdirSync(join(here, 'bench/cases')).map((f) => f.replace('.ts', ''));
  const run = (dir: string, deals: number[]) =>
    JSON.parse(execFileSync(process.execPath, [import.meta.filename, '--one', dir, names.join(), deals.join()], { encoding: 'utf8' })) as Record<string, { ms: number; answers: string }>;
  // A first look sets how many deals fill the time: 5 rounds of 3 processes of 3 passes.
  const look = run(here, names.map(() => 6));
  const each = (Number(seconds) * 1000) / (5 * 3 * 3 * names.length);
  const deals = names.map((n) => Math.max(4, Math.min(3000, Math.round(each / look[n]!.ms))));
  const sides = [copy, here, here];
  const ms: Record<string, number[]>[] = [{}, {}, {}];
  const answers: Record<string, string>[] = [{}, {}, {}];
  for (let round = 0; round < 5; round++) {
    for (const side of round & 1 ? [2, 1, 0] : [0, 1, 2]) {
      for (const [n, r] of Object.entries(run(sides[side]!, deals))) {
        (ms[side]![n] ??= []).push(r.ms);
        answers[side]![n] = r.answers;
      }
    }
  }
  const median = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1]!;
  console.log(`${''.padEnd(24)} ${'before'.padStart(9)} ${'now'.padStart(9)}   change   noise`);
  for (const n of names) {
    const [a, b, c] = ms.map((side) => median(side[n]!)) as [number, number, number];
    const now = (b + c) / 2;
    const change = (now / a - 1) * 100;
    const noise = (Math.abs(b - c) / now) * 100;
    const verdict = Math.abs(change) <= Math.max(3, noise * 1.5) ? 'no real change' : change < 0 ? 'FASTER' : 'SLOWER';
    console.log(`${n.padEnd(24)} ${a.toFixed(3).padStart(9)} ${now.toFixed(3).padStart(9)}  ${(change > 0 ? '+' : '') + change.toFixed(1).padStart(5)}%  ${noise.toFixed(1).padStart(5)}%   ${verdict}${answers[0]![n] === answers[1]![n] ? '' : ', different answers'}`);
  }
}
