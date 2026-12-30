import { describe } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { tangled } from '../../../test/late.ts';
import { yukon } from './rules.ts';

describe('yukon, by the referee', () => {
  checkRules('yukon', yukon());
  checkRules('yukon', yukon({ proofs: true }), { lost: 0 });
  describe('on tight endgames', () => checkRules('yukon', yukon({ proofs: true }), { positions: () => tangled(300) }));
});
