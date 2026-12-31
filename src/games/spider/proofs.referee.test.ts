// What Spider says of endgames. The lines it finds are in referee.test.ts, so that the two run at once.
import { describe, expect, it } from 'vitest';
import { Referee, write, type Position } from '../../../test/referee.ts';
import { hurried, pieces, winnable } from '../../../test/spider-ends.ts';
import { Solver } from '../../search/solve.ts';
import { spider } from './rules.ts';

describe.each([1, 2, 4] as const)('spider %i suit with proofs', (suits) => {
  const referee = new Referee(`spider-${suits}`);
  const game = spider({ suits, proofs: true });

  // The stock is out: mostly lost. Judged once, for both tests.
  let judged: { p: Position; truth: boolean | undefined }[] | undefined;
  const judge = (p: Position) => ({ p, truth: winnable(referee, referee.settle(p), 2_000) }); // undefined: too big to try everything
  const ends = () => (judged ??= hurried(referee, spider({ suits }), 0, 40).map(judge));

  it('its verdict on endgames is the truth', () => {
    const solver = new Solver(game);
    const count = { won: 0, lost: 0 };
    const positions = [
      ...ends(),
      ...pieces(suits, 4, 1, 1, 15).map(judge), // a deal to come: mostly winnable
      ...pieces(suits, 2, 0, 0.5, 60).map(judge),
    ];
    positions.forEach(({ p, truth }, i) => {
      if (truth === undefined) return;
      const { outcome } = solver.solve(write(p), { maxStates: 50_000 });
      if (outcome === 'gave-up') return; // no claim either way
      count[truth ? 'won' : 'lost']++;
      expect(outcome, `position ${i}: ${JSON.stringify(write(p))}`).toBe(truth ? 'solved' : 'unsolvable');
    });
    expect(count.won).toBeGreaterThanOrEqual(40);
    expect(count.lost).toBeGreaterThanOrEqual(10);
  });

  it('without proofs, it only says lost when it is', () => {
    const plain = new Solver(spider({ suits }));
    let lost = 0;
    for (const { p, truth } of ends()) {
      if (plain.solve(write(p), { maxStates: 20_000 }).outcome !== 'unsolvable') continue;
      lost++;
      expect(truth, JSON.stringify(write(p))).not.toBe(true);
    }
    expect(lost).toBeGreaterThanOrEqual(5);
  });
});
