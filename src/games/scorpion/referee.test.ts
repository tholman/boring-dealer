import { describe } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { scorpion } from './rules.ts';

describe('scorpion, by the referee', () => {
  checkRules('scorpion', scorpion(), { lost: 1, count: 60 });
});
