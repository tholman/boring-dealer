// How long until deal() gives you a game you've had? It walks from a random seed to
// the first that can be won, so it can only land on winnable ones, and more often on
// one with a long losing stretch before it. This counts what is left of the 2^32.
//   node bench/repeats.ts [name,name,... = all] [seconds a game = 2]
//
// With a share w of deals won, that's as good as w / (2 - w) x 2^32 equally likely
// ones, and a repeat is a coin toss after 1.18 x its square root. It also deals for
// real, and says if any came twice.
import { DEFAULT_TRIES, pick } from '../src/pick.ts';
import { GAMES } from '../test/games.ts';

declare const process: { argv: string[] };
declare const performance: { now(): number };
declare const console: { log(...args: unknown[]): void };

const [only = 'all', seconds = '2'] = process.argv.slice(2);
for (const name of only === 'all' ? Object.keys(GAMES) : only.split(',')) {
  const game = GAMES[name]!();
  const tables = new Set<string>();
  let deals = 0;
  let looked = 0;
  for (const end = performance.now() + Number(seconds) * 1000; performance.now() < end; deals++) {
    const picked = pick(game, Math.floor(Math.random() * 2 ** 32), { tries: DEFAULT_TRIES })!;
    looked += picked.k + 1;
    tables.add(JSON.stringify(picked.layout));
  }
  const won = deals / looked;
  const left = (won / (2 - won)) * 2 ** 32;
  console.log(`${name.padEnd(24)} ${String(deals).padStart(6)} dealt, ${deals - tables.size} twice | as good as ${(left / 1e6).toFixed(0).padStart(5)} million games, a repeat is a coin toss after ${Math.round(1.1774 * Math.sqrt(left)).toLocaleString('en')}`);
}
