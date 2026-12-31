import { describe } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { spider } from './rules.ts';

/** Deals that Spider 4 with proofs wins: it's one in twenty, and slow to give up. */
const WINS = [20026, 20057, 20060, 20093, 20099, 20104, 20119, 20183, 20216, 20217, 20221, 20222, 20233, 20242, 20257, 20263, 20308, 20313, 20362, 20478, 20481, 20486, 20508, 20511, 20561, 20563, 20565, 20599, 20612, 20644];

describe('spider, by the referee', () => {
  checkRules('spider-1', spider({ suits: 1 }));
  checkRules('spider-2', spider({ suits: 2 }));
  checkRules('spider-4', spider({ suits: 4 }));
  for (const suits of [1, 2, 4] as const) checkRules(`spider-${suits}`, { ...spider({ suits, proofs: true }), complete: false }, suits === 4 ? { wins: WINS } : {});
});
