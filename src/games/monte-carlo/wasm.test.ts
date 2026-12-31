import { describe } from 'vitest';
import { checkWasm } from '../../../test/check-wasm.ts';
import { monteCarlo } from './rules.ts';

describe('monte-carlo in WebAssembly', () => {
  checkWasm(monteCarlo());
});
