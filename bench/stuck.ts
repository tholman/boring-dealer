// The deals we give up on, with more and more time: what were they really?
//   node bench/stuck.ts [name,name,... = all] [most stuck deals a game = 40] [ms = 10,100,1000]
// Lists the ones that took longest, to look into.
import { Solver } from '../src/search/solve.ts';
import { GAMES } from '../test/games.ts';

declare const process: { argv: string[] };
declare const console: { log(...args: unknown[]): void };

const [only = 'all', most = '40', times = '10,100,1000'] = process.argv.slice(2);
const steps = times.split(',').map(Number);
for (const name of only === 'all' ? Object.keys(GAMES) : only.split(',')) {
  const game = GAMES[name]!();
  const solver = new Solver(game);
  let deals = 0;
  let left: number[] = [];
  for (let seed = 3_000_001; left.length < Number(most) && deals < 3_000; seed++, deals++) {
    if (solver.solve(game.deal(seed)).outcome === 'gave-up') left.push(seed);
  }
  const stuck = left.length;
  const line = [`${name.padEnd(22)} ${String(stuck).padStart(3)} stuck of ${String(deals).padStart(4)}`];
  const hard: string[] = [];
  let [won, lost] = [0, 0];
  for (const ms of stuck ? steps : []) {
    left = left.filter((seed) => {
      const { outcome } = solver.solve(game.deal(seed), { ms });
      if (outcome === 'solved') won++;
      if (outcome === 'unsolvable') lost++;
      if (outcome !== 'gave-up' && ms === steps.at(-1)) hard.push(`${seed} ${outcome === 'solved' ? 'won' : 'lost'}`);
      return outcome === 'gave-up';
    });
    line.push(`${ms} ms: ${won} won ${lost} lost ${left.length} left`);
  }
  console.log(line.join(' | '));
  if (hard.length) console.log(`  took longest: ${hard.slice(0, 6).join(', ')}`);
  if (left.length) console.log(`  still stuck: ${left.slice(0, 8).join(', ')}`);
}
