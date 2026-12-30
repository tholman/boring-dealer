import { describe, expect, it } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { Referee, write } from '../../../test/referee.ts';
import { hurried, pieces, winnable } from '../../../test/spider-ends.ts';
import { Solver } from '../../search/solve.ts';
import { spider } from './rules.ts';

describe('spider, by the referee', () => {
  checkRules('spider-1', spider({ suits: 1 }));
  checkRules('spider-2', spider({ suits: 2 }));
  checkRules('spider-4', spider({ suits: 4 }));
});

describe.each([1, 2, 4] as const)('spider %i suit with proofs', (suits) => {
  const referee = new Referee(`spider-${suits}`);
  const game = spider({ suits, proofs: true });
  checkRules(`spider-${suits}`, { ...game, complete: false }); // its lines

  it('its verdict on endgames is the truth', () => {
    const solver = new Solver(game);
    const count = { won: 0, lost: 0 };
    const positions = [
      ...hurried(referee, spider({ suits }), 0, 40), // the stock is out: mostly lost
      ...pieces(suits, 4, 1, 1, 15), // a deal to come: mostly winnable
      ...pieces(suits, 2, 0, 0.5, 60),
    ];
    positions.forEach((p, i) => {
      const truth = winnable(referee, referee.settle(p), 2_000);
      if (truth === undefined) return; // too big to try everything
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
    for (const p of hurried(referee, spider({ suits }), 0, 40)) {
      if (plain.solve(write(p), { maxStates: 20_000 }).outcome !== 'unsolvable') continue;
      lost++;
      expect(winnable(referee, referee.settle(p), 2_000), JSON.stringify(write(p))).not.toBe(true);
    }
    expect(lost).toBeGreaterThanOrEqual(5);
  });
});
