import { describe } from 'vitest';
import { monteCarlo } from './rules.ts';
import { checkBits } from '../../../test/check-bits.ts';

describe('monte carlo bits', () => checkBits(monteCarlo()));
