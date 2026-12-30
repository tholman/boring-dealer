import { describe } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { monteCarlo } from './rules.ts';

describe('monte carlo, by the referee', () => checkRules('monte-carlo', monteCarlo()));
