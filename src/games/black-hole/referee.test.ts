import { describe } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { blackHole } from './rules.ts';

describe('black hole, by the referee', () => {
  checkRules('black-hole', blackHole());
});
