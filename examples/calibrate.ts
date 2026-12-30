// Finds your game's thirds for `grading`:
//   node --conditions=dealer-source examples/calibrate.ts
// Prints both ways of grading; use the one whose scores spread out.
import { Grader } from 'boring-dealer/kit';
import { blackHole } from './black-hole.ts';

declare const console: { log(...args: unknown[]): void };

const game = blackHole();
for (const by of ['player', 'search'] as const) {
  const grader = new Grader({ ...game, grading: { by, cuts: [0, 0] } });
  const scores: number[] = [];
  for (let seed = 1; scores.length < 300; seed++) {
    const r = grader.grade(game.deal(seed));
    if (r.outcome === 'solved') scores.push(r.score);
  }
  scores.sort((a, b) => a - b);
  console.log(by, 'cuts:', [scores[100], scores[200]], 'from', scores[0], 'to', scores[299]);
}
