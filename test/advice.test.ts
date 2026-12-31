// Locks what each game says about a deal: its hint, its odds, and how hard it
// is. As in golden.test.ts, a changed digest is a changed answer, and with it
// the deals picked by difficulty or odds: update one only on purpose.
import { describe, expect, it } from 'vitest';
import { dealerFor } from '../src/dealer.ts';
import { Grader } from '../src/grade.ts';
import { fnv } from './fnv.ts';
import { GAMES } from './games.ts';

const DIGESTS: Record<string, string> = {
  freecell: 'dc6ddef9',
  'eight-off': '6b7340a8',
  'klondike-draw1': 'c3d47a5f',
  'klondike-draw3': 'b4ffdd55',
  'klondike-draw3-reverse': 'c2db8659',
  'spider-1': 'dedb24d2',
  'spider-2': 'a4d3769f',
  'spider-4': '7ee4c60a',
  canfield: '6abe87ca',
  yukon: '827fb72a',
  scorpion: '805a56b0',
  'forty-thieves': '7b356f3e',
  tripeaks: 'b0605592',
  pyramid: '3d71ebec',
  'monte-carlo': 'c9158780',
  golf: '6efc997d',
  'aces-up': '7281bbba',
  'black-hole': '992a3ba6',
};

function digest(name: string): string {
  const game = GAMES[name]!();
  const dealer = dealerFor(game);
  const grader = new Grader(game);
  const lines: string[] = [];
  for (let seed = 1; seed <= 12; seed++) {
    const { table } = dealer.shuffle(seed);
    const { outcome, states, score } = { score: -1, ...grader.grade(table) };
    lines.push(`${outcome} ${states} ${score} ${dealer.difficulty(table)} ${dealer.odds(table)} ${dealer.odds(table, { plays: 7 })} ${JSON.stringify(dealer.hint(table))}`);
  }
  for (const difficulty of ['easy', 'medium', 'hard'] as const) lines.push(`${difficulty} ${dealer.deal(1, { difficulty }).seed}`);
  return fnv(lines.join('\n'));
}

describe('hint, odds and difficulty', () => {
  it.each(Object.keys(GAMES))('%s says exactly what is locked', (name) => {
    expect(digest(name)).toBe(DIGESTS[name]);
  });
});
