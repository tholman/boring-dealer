// A fair hint: what to do next, knowing only what the player can see. The
// face-down cards are dealt out again at random among their places, many
// times; each arrangement is solved, and the first steps of the wins are
// counted. The step that starts the most wins is the best bet. Mark a card
// the player has seen (a stock gone through once) as face up.

import { formatCard, type Card } from './cards/cards.ts';
import { readCard, type Layout, type LayoutCard } from './cards/layout.ts';
import { shuffle } from './cards/rng.ts';
import type { Step } from './cards/step.ts';
import { seedOf, whole, type Seed } from './check.ts';
import type { Game } from './game.ts';
import { Solver, type SolveOptions } from './search/solve.ts';

export interface HintOptions extends SolveOptions {
  /** Arrangements of the face-down cards to try. Default 20; with none face down, one is enough. */
  samples?: number;
  /** Picks the arrangements. Default 1. */
  seed?: Seed;
  /** Stop once no other step can win more: only which step comes first is then right, not the counts. */
  best?: boolean;
}

export interface Hint {
  step: Step;
  /** Arrangements won by a line that starts with this step. */
  wins: number;
  /** Arrangements tried. */
  samples: number;
}

/** Next steps, best first. Empty when no arrangement was won. */
export function hint<S, G extends string>(game: Game<S, G>, layout: Layout<NoInfer<G>>, options: HintOptions = {}): Hint[] {
  const { samples = 20, seed = 1, best = false, ...solving } = options;
  whole('samples', samples, 1);
  const first = seedOf(seed);
  const hidden: Card[] = [];
  const groups = Object.entries(layout as Layout).map(([group, piles]) => {
    const read = (piles ?? []).map((p) => p.map((c: LayoutCard) => readCard(c)));
    for (const p of read) for (const c of p) if (!c.faceUp) hidden.push(c.card);
    return [group, read] as const;
  });
  hidden.sort((a, b) => a - b); // so nothing of their true order is left to leak into a guess
  const tries = hidden.length > 1 ? samples : 1;
  const solver = new Solver(game);
  const hints = new Map<string, Hint>();
  for (let i = 0; i < tries; i++) {
    const cards = shuffle(hidden, (first + i) >>> 0);
    let next = 0;
    const guess = Object.fromEntries(groups.map(([group, piles]) => [group, piles.map((p) => p.map((c) => formatCard(c.faceUp ? c.card : cards[next++]!, c.faceUp)))]));
    const step = solver.solve(guess as unknown as Layout<G>, solving).steps?.[0];
    if (!step) continue;
    const name = JSON.stringify(step);
    const h = hints.get(name);
    if (h) h.wins++;
    else hints.set(name, { step, wins: 1, samples: tries });
    if (best && settled([...hints.values()], tries - 1 - i)) break;
  }
  return [...hints.values()].sort((a, b) => b.wins - a.wins); // stable: equal ones stay in the order found
}

/** With `left` more to come, can none catch up with the first of the best? Of equals, the one found first wins. */
function settled(hints: readonly Hint[], left: number): boolean {
  const lead = hints.reduce((a, b) => (b.wins > a.wins ? b : a));
  const at = hints.indexOf(lead);
  return left <= lead.wins && hints.every((h, i) => h === lead || h.wins + left < lead.wins + (i < at ? 0 : 1));
}
