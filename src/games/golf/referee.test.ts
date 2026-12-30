import { describe } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { golf } from './rules.ts';

describe('golf, by the referee', () => {
  checkRules('golf', golf());
});
