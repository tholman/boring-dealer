// How many deals can be won at all? Solves fresh ones and counts three ways it can go:
// won (it found a win), lost (proven that nobody can) and unsure (it hit its limit).
// The true share that can be won is somewhere from won to won + unsure.
//   node bench/odds.ts [name,name,...] [deals = 10000]
import { Solver } from '../src/search/solve.ts';
import { GAMES } from '../test/games.ts';

declare const process: { argv: string[] };
declare const console: { log(...args: unknown[]): void };

const [only, count = '10000'] = process.argv.slice(2);
const deals = Number(count);
for (const name of only ? only.split(',') : Object.keys(GAMES)) {
  const make = GAMES[name];
  if (!make) throw new Error(`no game "${name}", only ${Object.keys(GAMES).join(', ')}`);
  const game = make();
  const solver = new Solver(game);
  const said = { solved: 0, unsolvable: 0, 'gave-up': 0 };
  for (let seed = 1_000_001; seed <= 1_000_000 + deals; seed++) said[solver.solve(game.deal(seed)).outcome]++;
  const share = (n: number) => `${((100 * n) / deals).toFixed(1).padStart(5)}%`;
  // Two standard errors: another lot of deals lands this close 19 times in 20.
  const p = said.solved / deals;
  const give = (200 * Math.sqrt((p * (1 - p)) / deals)).toFixed(1);
  console.log(`${name.padEnd(22)} ${deals} deals  won ${share(said.solved)}  lost ${share(said.unsolvable)}  unsure ${share(said['gave-up'])}  (give or take ${give})`);
}
