// Something looks wrong with a deal? This looks into it, and prints what to paste into an issue:
//   npm run report -- klondike-draw3 411090415
//   npm run report -- freecell '{"tableau":[["KS"], ...], "cell":[...], "foundation":[...]}'
// It solves the deal three ways that must agree, and checks the win with the referee.
import { readFileSync } from 'node:fs';
import { seedOf } from '../src/check.ts';
import type { Game } from '../src/game.ts';
import { Solver } from '../src/search/solve.ts';
import { GAMES } from './games.ts';
import { read, Referee } from './referee.ts';

declare const process: { argv: string[]; version: string; platform: string; arch: string; exitCode: number };
declare const console: { log(...args: unknown[]): void };

/** As dealer.ts says it. */
const SAYS = { solved: 'won', unsolvable: 'lost', 'gave-up': 'unsure' };

/** `what` is a seed, or a table as JSON. */
export function report(name: string, what: string): { text: string; wrong: string[] } {
  const make = GAMES[name];
  if (!make) throw new Error(`no game "${name}", only ${Object.keys(GAMES).join(', ')}`);
  const game = make();
  const table = what.trim().startsWith('{') ? JSON.parse(what) : game.deal(seedOf(/^\d+$/.test(what) ? Number(what) : what));
  const ways: Record<string, Game> = {
    WebAssembly: game,
    TypeScript: { ...game, search: undefined },
    'the readable rules': { ...game, search: undefined, bits: undefined },
  };
  const wrong: string[] = [];
  const said = new Set<string>();
  const lines = Object.entries(ways).map(([way, its]) => {
    const { outcome, states, steps } = new Solver(its).solve(table);
    said.add(outcome);
    let line = `- ${way}: ${SAYS[outcome]}, ${states} positions`;
    if (!steps) return line;
    line += `, ${steps.length} steps`;
    try {
      const referee = new Referee(name);
      let p = referee.settle(read(table));
      for (const step of steps) p = referee.play(p, step);
      if (!referee.won(p)) wrong.push(`${way}: the referee says that's not a win`);
    } catch (e) {
      wrong.push(`${way}: the referee stopped it. ${String(e)}`);
    }
    return line;
  });
  if (said.size > 1) wrong.push('the three ways do not agree');
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const text = [
    `**${name}**, boring-dealer ${version}, Node ${process.version}, ${process.platform} ${process.arch}`,
    '',
    ...lines,
    `- ${wrong.length > 0 ? `WRONG: ${wrong.join('; ')}` : 'All three agree.'}`,
    '',
    '```json',
    JSON.stringify(table),
    '```',
  ].join('\n');
  return { text, wrong };
}

if (process.argv[1]?.endsWith('report.ts')) {
  const [name, ...what] = process.argv.slice(2);
  if (!name || what.length === 0) {
    console.log(`npm run report -- <game> <seed or table>\n\nGames: ${Object.keys(GAMES).join(', ')}`);
    process.exitCode = 1;
  } else {
    const { text, wrong } = report(name, what.join(' '));
    console.log(text);
    if (wrong.length > 0) process.exitCode = 1;
  }
}
