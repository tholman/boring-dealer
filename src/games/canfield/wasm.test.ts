import { describe } from 'vitest';
import { checkWasm } from '../../../test/check-wasm.ts';
import { canfield } from './rules.ts';

describe('canfield in WebAssembly', () => {
  checkWasm(canfield());
});
