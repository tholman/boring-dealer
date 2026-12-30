import { describe } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { buried } from '../../../test/late.ts';
import { eightOff } from './rules.ts';

describe('eight off, by the referee', () => {
  checkRules('eight-off', eightOff(), { lost: 0 }); // with so much room nothing late is lost: see the next one
  checkRules('eight-off', eightOff(), { positions: () => buried(200) });
});
