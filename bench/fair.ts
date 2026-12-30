// How often can you win when you can't see the hidden cards?
//   node bench/fair.ts <name> [seconds = 30] [guesses = 20] [maxStates = 2000] [first = 0]
//
// The player deals the cards it hasn't seen out at random, many times, solves
// each guess, plays the first step that starts the most wins, and follows that
// line until a new card turns up. test/referee.ts holds the real cards. It is
// a strong player, not a perfect one, so its wins are a floor.
//
// The last part sorts the winnable deals by our difficulty: easy ones should be
// won most often.
import { mulberry32 } from '../src/cards/rng.ts';
import { Grader } from '../src/grade.ts';
import type { Game } from '../src/game.ts';
import { Solver } from '../src/search/solve.ts';
import { GAMES } from '../test/games.ts';
import { read, Referee, write, type Card, type Position, type RefStep } from '../test/referee.ts';

declare const process: { argv: string[] };
declare const performance: { now(): number };
declare const console: { log(...args: unknown[]): void };

type Spot = [group: string, pile: number, at: number];
const TURNS = 400;

/** TriPeaks: the two cards on each card, by place. */
const COVERS = Array.from({ length: 28 }, (_, i) => {
  if (i < 3) return [3 + 2 * i, 4 + 2 * i];
  if (i < 9) return [i + 6 + ((i - 3) >> 1), i + 7 + ((i - 3) >> 1)];
  return i < 18 ? [i + 9, i + 10] : [];
});

const id = (c: Card) => c.rank + c.suit;

class FairPlayer {
  private readonly referee: Referee;
  private readonly solver: Solver<unknown>;
  private readonly known = new Set<string>();

  private readonly name: string;
  private readonly game: Game;
  private readonly guesses: number;
  private readonly maxStates: number;

  constructor(name: string, game: Game, guesses: number, maxStates: number) {
    this.name = name;
    this.game = game;
    this.guesses = guesses;
    this.maxStates = maxStates;
    this.referee = new Referee(name);
    this.solver = new Solver(game);
  }

  /** The places whose card the player doesn't know. */
  private hidden(p: Position): Spot[] {
    const out: Spot[] = [];
    for (const g of ['tableau', 'stock']) {
      p[g]?.forEach((pile, i) => pile.forEach((c, at) => {
        if (c.up || this.known.has(id(c))) return;
        if (this.name === 'tripeaks' && g === 'tableau' && COVERS[i]!.every((k) => p.tableau![k]!.length === 0)) return;
        out.push([g, i, at]);
      }));
    }
    return out;
  }

  /** Klondike's stock comes round again, and the player remembers it. */
  private see(p: Position): void {
    if (!this.name.startsWith('klondike')) return; // the others never turn a card back down
    for (const g in p) for (const pile of p[g]!) for (const c of pile) if (c.up) this.known.add(id(c));
  }

  /** The line to follow from here, or undefined when no guess can be won. */
  private plan(p: Position, spots: Spot[], rng: () => number): readonly RefStep[] | undefined {
    // Sorted, so nothing of their true order is left to leak into a guess.
    const pool = spots.map(([g, i, at]) => p[g]![i]![at]!).sort((a, b) => a.rank - b.rank || (a.suit < b.suit ? -1 : 1));
    const votes = new Map<string, { wins: number; steps: readonly RefStep[] }>();
    for (let k = spots.length > 1 ? this.guesses : 1; k > 0; k--) {
      const cards = pool.slice();
      for (let i = cards.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [cards[i], cards[j]] = [cards[j]!, cards[i]!];
      }
      const guess: Position = {};
      for (const g in p) guess[g] = p[g]!.map((pile) => pile.slice());
      spots.forEach(([g, i, at], n) => (guess[g]![i]![at] = { ...cards[n]!, up: guess[g]![i]![at]!.up }));
      const { steps } = this.solver.solve(write(guess), { maxStates: this.maxStates });
      if (!steps) continue;
      const first = JSON.stringify(steps[0]);
      const vote = votes.get(first);
      if (vote) vote.wins++;
      else votes.set(first, { wins: 1, steps });
    }
    return [...votes.values()].sort((a, b) => b.wins - a.wins)[0]?.steps;
  }

  /** One game of the deal of `seed`. */
  wins(seed: number): boolean {
    const { referee } = this;
    const rng = mulberry32(seed ^ 0x9e3779b9);
    this.known.clear();
    let p = read(this.game.deal(seed) as Record<string, string[][]>);
    for (let turn = 0; turn < TURNS; turn++) {
      p = referee.settle(p);
      this.see(p);
      if (referee.won(p)) return true;
      const spots = this.hidden(p);
      const steps = this.plan(p, spots, rng);
      if (!steps) return false;
      for (const step of steps) {
        p = referee.play(p, step);
        this.see(p);
        if (this.hidden(p).length !== spots.length) break;
      }
    }
    return false;
  }
}

const [name = 'klondike-draw3', seconds = '30', guesses = '20', maxStates = '2000', first = '0'] = process.argv.slice(2);
const make = GAMES[name];
if (!make) throw new Error(`no game ${name}, only ${Object.keys(GAMES).join(', ')}`);
const game = make();
const player = new FairPlayer(name, game, +guesses, +maxStates);
const grader = new Grader(game);
const by = { easy: [0, 0], medium: [0, 0], hard: [0, 0] };
let deals = 0;
let won = 0;
let winnable = 0;
const percent = (k: number, n: number) => (n === 0 ? '-' : `${((100 * k) / n).toFixed(1)}% ±${(196 * Math.sqrt(((k / n) * (1 - k / n)) / n)).toFixed(1)}`);
for (const start = performance.now(); performance.now() - start < +seconds * 1000; ) {
  const seed = Math.imul(+first + ++deals, 2654435761) >>> 0;
  const win = player.wins(seed);
  if (win) won++;
  const graded = grader.grade(game.deal(seed));
  if (graded.outcome !== 'solved') continue;
  winnable++;
  by[graded.difficulty][0]! += win ? 1 : 0;
  by[graded.difficulty][1]!++;
}
console.log(
  `${name}: ${deals} deals, won ${percent(won, deals)} (${percent(winnable, deals)} seeing every card).`,
  Object.entries(by).map(([d, [w, n]]) => `${d} ${percent(w!, n!)}`).join(', '),
);
