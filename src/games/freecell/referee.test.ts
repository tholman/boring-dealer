import { describe } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { jammed } from '../../../test/late.ts';
import { freecell } from './rules.ts';

describe('freecell, by the referee', () => {
  checkRules('freecell', freecell(), { lost: 0 }); // with so much room nothing late is lost: see the next two, and Microsoft's impossible deals
  checkRules('freecell', freecell({ cells: 1, columns: 3 }), { positions: () => jammed(1, 3, 200) });
  checkRules('freecell', freecell({ cells: 2, columns: 2 }), { positions: () => jammed(2, 2, 200) });
});
