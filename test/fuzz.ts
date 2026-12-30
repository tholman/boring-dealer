// The referee's checks, for as long as you like, on seeds nothing else uses:
//   npm run fuzz -- [seconds a game = 10] [name,name,...] [first seed, to do a run again]
// Prints any position the dealer judges wrongly, or any step the rules forbid.
// Most of the time goes on positions near the end, where the referee can work out the truth. A quarter of it goes on
// whole fresh deals: the referee plays each win out, and at steps along it, where it's known to be winnable, a search
// through everything must never say it's lost.
import { acesUp, freecell, yukon } from '../src/games/index.ts';
import type { Game } from '../src/game.ts';
import type { Step } from '../src/cards/step.ts';
import { Solver } from '../src/search/solve.ts';
import { GAMES } from './games.ts';
import { crowded, dug, jammed, late, tangled, thin } from './late.ts';
import { read, Referee, write } from './referee.ts';

declare const process: { argv: string[]; exitCode: number };
declare const performance: { now(): number };
declare const console: { log(...args: unknown[]): void };

/** Steps of a win between two questions. */
const ASK_EVERY = 5;

const [seconds = '10', only, first] = process.argv.slice(2);
const all: Record<string, () => Game> = { ...GAMES, 'aces-up-complete': () => acesUp({ proofs: true }), 'yukon-complete': () => yukon({ proofs: true }), 'freecell-tight': () => freecell({ cells: 1, columns: 3 }), 'freecell-tight-2': () => freecell({ cells: 2, columns: 2 }) };
const base = first ? Number(first) : Math.floor(Math.random() * 1e9);
for (const [name, make] of Object.entries(all)) {
  if (only && !only.split(',').includes(name)) continue;
  const game = make();
  const referee = new Referee(name.replace(/-(complete|tight.*)$/, ''));
  const solver = new Solver(game);
  const whole = game.whole && new Solver(game.whole()); // what a timed solve turns to
  const prover = whole ?? (game.complete === false ? undefined : solver); // says lost only when it is
  const count = { lines: 0, won: 0, lost: 0, hopeless: 0, whole: 0, deals: 0, wins: 0, asked: 0, wrong: 0 };
  const wrong = (what: string) => {
    count.wrong++;
    process.exitCode = 1;
    console.log(`WRONG ${name}: ${what}`);
  };
  /** Every position of a line, the first one settled. The referee throws at a step it doesn't allow. */
  const playOut = (p: Parameters<typeof referee.settle>[0], line: readonly Step[]) => {
    const all = [referee.settle(p)];
    for (const step of line) all.push(referee.play(all.at(-1)!, step));
    return all;
  };
  const start = performance.now();
  const wholeDeals = start + Number(seconds) * 250;
  // The tight FreeCells are only for their small tables.
  for (let seed = base; !name.includes('tight') && performance.now() < wholeDeals; seed++) {
    const layout = game.deal(seed);
    count.deals++;
    try {
      const { steps } = solver.solve(layout);
      if (!steps) continue;
      count.wins++;
      const line = playOut(read(layout), steps);
      if (!referee.won(line.at(-1)!)) wrong(`not won: deal ${seed}`);
      for (let i = seed % ASK_EVERY; prover && i < line.length - 1; i += ASK_EVERY) {
        count.asked++;
        if (prover.solve(write(line[i]!), { maxStates: 2_000, strategy: 'depth-first' }).outcome === 'unsolvable') wrong(`called lost ${i} steps into a win: deal ${seed}`);
      }
    } catch (e) {
      wrong(`deal ${seed}: ${String(e)}`);
    }
  }
  /** Fifty positions or so near the end, of the kinds this game can go wrong in. */
  const pick = (seed: number) => {
    const every = Math.floor((seed - base) / 50);
    const lines = () => late(referee, { ...game, complete: false }, 10, seed);
    if (name === 'freecell-tight') return jammed(1, 3, 50, seed);
    if (name === 'freecell-tight-2') return jammed(2, 2, 50, seed);
    if (name === 'yukon-complete' && every % 2 === 1) return tangled(50, seed);
    if (name === 'forty-thieves' && every % 2 === 1) return crowded(20, seed);
    if (name.startsWith('klondike')) return [...lines(), ...dug(referee, 40, seed)];
    if (name === 'canfield') return [...lines(), ...thin(referee, 40, seed)];
    return late(referee, game, 10, seed);
  };
  const end = start + Number(seconds) * 1000;
  for (let seed = base; performance.now() < end; seed += 50) {
    try {
      // Each is played there through the referee, so an illegal step throws.
      const positions = pick(seed);
      for (const p of positions) {
        count.lines++;
        const layout = write(p);
        const { outcome, steps } = solver.solve(layout, { maxStates: 100_000 });
        const last = whole?.solve(layout, { maxStates: 20_000, strategy: 'depth-first' });
        for (const line of [steps, last?.steps]) {
          if (!line) continue;
          if (!referee.won(playOut(p, line).at(-1)!)) wrong(`not won: ${JSON.stringify(layout)}`);
        }
        if (last?.outcome === 'unsolvable') {
          count.whole++;
          if (steps || referee.winnable(p, 3_000)) wrong(`the whole search calls it lost, but it can be won: ${JSON.stringify(layout)}`);
        }
        // Asked of every position here, not only after a long search.
        const hopeless = game.hopeless?.(game.load(layout)) ?? false;
        if (hopeless) count.hopeless++;
        if (hopeless && steps) wrong(`won, but called hopeless: ${JSON.stringify(layout)}`);
        if (game.complete === false && !hopeless) continue;
        const truth = referee.winnable(p, 3_000);
        if (hopeless && truth) wrong(`called hopeless, but it can be won: ${JSON.stringify(layout)}`);
        if (game.complete === false) continue;
        if (truth === undefined) continue;
        count[truth ? 'won' : 'lost']++;
        if (outcome !== (truth ? 'solved' : 'unsolvable')) wrong(`${outcome}, but ${truth ? 'it can be won' : 'it is lost'}: ${JSON.stringify(layout)}`);
      }
    } catch (e) {
      wrong(String(e));
    }
  }
  console.log(name.padEnd(24), JSON.stringify(count), `seeds from ${base}`);
}
