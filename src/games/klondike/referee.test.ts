import { describe } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { dug } from '../../../test/late.ts';
import { Referee } from '../../../test/referee.ts';
import { klondike } from './rules.ts';

describe('klondike, by the referee', () => {
  // `from`: seeds with a position in them that a key without the draw's place gets wrong.
  for (const [name, options, from] of [['klondike-draw1', { draw: 1 }, 0], ['klondike-draw3', { draw: 3 }, 0], ['klondike-draw3-reverse', { draw: 3, reverse: true }, 3_100]] as const) {
    const game = klondike(options);
    checkRules(name, { ...game, complete: false }); // its lines
    checkRules(name, game, { positions: () => dug(new Referee(name), 200, from), lost: 25 }); // its verdicts
  }
});
