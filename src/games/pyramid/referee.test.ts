import { describe } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { pyramid } from './rules.ts';

describe('pyramid, by the referee', () => {
  checkRules('pyramid', pyramid());
});
