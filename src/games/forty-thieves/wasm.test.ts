import { describe } from 'vitest';
import { checkWasm } from '../../../test/check-wasm.ts';
import { fortyThieves } from './rules.ts';

describe('forty-thieves in WebAssembly', () => {
  checkWasm(fortyThieves());
});
