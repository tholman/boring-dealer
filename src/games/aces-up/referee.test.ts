import { describe } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { acesUp } from './rules.ts';

describe('aces-up, by the referee', () => {
  checkRules('aces-up', acesUp());
  checkRules('aces-up', acesUp({ proofs: true }));
});
