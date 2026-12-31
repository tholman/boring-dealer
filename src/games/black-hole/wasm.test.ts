import { describe } from 'vitest';
import { checkWasm } from '../../../test/check-wasm.ts';
import { blackHole } from './rules.ts';

describe('black-hole in WebAssembly', () => {
  checkWasm(blackHole());
});
