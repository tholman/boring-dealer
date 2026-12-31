import { describe } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { spider } from './rules.ts';

describe('spider, by the referee', () => {
  checkRules('spider-1', spider({ suits: 1 }));
  checkRules('spider-2', spider({ suits: 2 }));
  checkRules('spider-4', spider({ suits: 4 }));
  for (const suits of [1, 2, 4] as const) checkRules(`spider-${suits}`, { ...spider({ suits, proofs: true }), complete: false });
});
