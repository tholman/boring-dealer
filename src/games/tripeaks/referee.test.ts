import { describe } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { tripeaks } from './rules.ts';

describe('tripeaks, by the referee', () => {
  checkRules('tripeaks', tripeaks());
});
