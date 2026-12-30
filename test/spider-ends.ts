// Spider positions small enough to try everything, and the trying: the
// referee's own winnable() is too slow for ten columns.

import { mulberry32, shuffle } from '../src/cards/rng.ts';
import type { Step } from '../src/cards/step.ts';
import type { Game } from '../src/game.ts';
import { read, type Position, type Referee } from './referee.ts';

/** Spider, played to the end of its last deal but `rows` by someone in a hurry: mostly the first move listed, sometimes any. Mostly lost, and few moves left. */
export function hurried(referee: Referee, game: Game, rows: number, count: number, from = 1): Position[] {
  const out: Position[] = [];
  const moves = new Int32Array(game.maxMoves);
  for (let seed = from; out.length < count; seed++) {
    const rng = mulberry32(seed);
    const deal = game.deal(seed);
    const s = game.load(deal);
    let p = read(deal);
    for (let quick = 0; quick < 40; quick++) {
      const n = game.moves(s, moves, 0);
      const left = p.stock![0]!.length / 10 - rows;
      if (n === 0 || (left === 0 && quick > 15)) break;
      const steps: Step[] = [];
      const at = (i: number) => (steps.length = 0, game.steps(s, moves[i]!, steps), steps[0]!.type === 'deal');
      let pick = Math.floor(rng() ** 3 * n);
      if (quick > 25 && left > 0 && at(n - 1)) pick = n - 1; // enough of this: the next deal
      if (at(pick)) {
        if (left === 0) break;
        quick = 0;
      }
      for (const step of steps) p = referee.play(p, step);
      game.play(s, moves[pick]!);
    }
    if (p.stock![0]!.length === rows * 10 && !referee.won(p)) out.push(p);
  }
  return out;
}

const NAMES = ['K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2', 'A'];

/** The last `runs` runs in pieces, a card in `cut` ending one, with `rows` deals to come: mostly winnable. */
export function pieces(suits: number, runs: number, rows: number, cut: number, count: number, from = 0): Position[] {
  return Array.from({ length: count }, (_, i) => {
    const rng = mulberry32(from + i);
    const int = (n: number) => Math.floor(rng() * n);
    const home = Array.from({ length: 8 }, (_, k) => 'SHDC'[k % suits]!);
    let parts: string[][] = [];
    for (let k = 0; k < runs; k++) {
      const suit = home.splice(int(home.length), 1)[0]!;
      parts.push([]);
      for (const n of NAMES) {
        parts[parts.length - 1]!.push(n + suit);
        if (rng() < cut) parts.push([]);
      }
    }
    const stock: string[] = [];
    while (stock.length < rows * 10) {
      const card = parts[int(parts.length)]!.pop();
      if (card) stock.splice(int(stock.length + 1), 0, `~${card}`);
    }
    parts = shuffle(parts.filter((part) => part.length > 0), from + i);
    const tableau: string[][] = Array.from({ length: 10 }, () => []);
    parts.forEach((part, k) => tableau[k < 10 ? k : int(10)]!.push(...part));
    const rank = (c: string) => NAMES.indexOf(c.slice(0, -1));
    for (const t of tableau) {
      let up = t.length - 1;
      while (up > 0 && rank(t[up]!) === rank(t[up - 1]!) + 1 && rng() < 0.9) up--;
      for (let k = 0; k < up; k++) t[k] = `~${t[k]}`;
    }
    return read({ tableau, stock: [stock], foundation: Array.from({ length: 8 }, (_, k) => (k < home.length ? NAMES.map((n) => n + home[k]!) : [])) });
  });
}

/** The cards, columns in order; once the stock is empty nothing can tell one column from another, so any order. */
function key(p: Position): string {
  const columns = p.tableau!.map((t) => t.map((c) => (c.up ? '' : '~') + c.rank + c.suit).join(' '));
  if (p.stock![0]!.length === 0) columns.sort();
  return `${columns.join('|')}|${p.stock![0]!.length}`;
}

/** How tidy it is: cards home, and cards on the one they belong on. */
function tidy(p: Position): number {
  let sum = 0;
  for (const f of p.foundation!) sum += 2 * f.length;
  for (const t of p.tableau!) t.forEach((c, i) => (sum += i > 0 && t[i - 1]!.up && t[i - 1]!.rank === c.rank + 1 ? (t[i - 1]!.suit === c.suit ? 2 : 1) : 0));
  return sum;
}

/** Can it be won at all? Tries every step the referee allows, tidiest position first; undefined when there are more than `limit` positions. */
export function winnable(referee: Referee, start: Position, limit: number): boolean | undefined {
  const seen = new Set([key(start)]);
  const queue: Position[][] = [];
  const add = (p: Position) => (queue[tidy(p)] ??= []).push(p);
  add(start);
  while (queue.length > 0) {
    const p = queue[queue.length - 1]?.pop();
    if (!p) {
      queue.pop();
      continue;
    }
    if (referee.won(p)) return true;
    for (const next of referee.nexts(p)) {
      const k = key(next);
      if (seen.has(k)) continue;
      if (seen.size >= limit) return undefined;
      seen.add(k);
      add(next);
    }
  }
  return false;
}
