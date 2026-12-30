import { describe } from 'vitest';
import { canfield } from './rules.ts';
import { checkBits } from '../../../test/check-bits.ts';

describe('canfield bits', () => checkBits(canfield()));
