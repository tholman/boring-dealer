import { describe } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { thin } from '../../../test/late.ts';
import { Referee } from '../../../test/referee.ts';
import { canfield } from './rules.ts';

describe('canfield, by the referee', () => {
  checkRules('canfield', { ...canfield(), complete: false }); // its lines
  checkRules('canfield', canfield(), { positions: () => thin(new Referee('canfield'), 450), lost: 25 }); // its verdicts
});
