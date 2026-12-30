import { describe } from 'vitest';
import { klondike } from './rules.ts';
import { checkBits } from '../../../test/check-bits.ts';

describe('klondike bits', () => {
  for (const draw of [1, 3] as const) for (const reverse of [false, true]) checkBits(klondike({ draw, reverse }));
});
