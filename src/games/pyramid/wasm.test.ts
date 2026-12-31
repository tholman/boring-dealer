import { describe } from 'vitest';
import { checkWasm } from '../../../test/check-wasm.ts';
import { pyramid } from './rules.ts';

describe('pyramid in WebAssembly', () => {
  checkWasm(pyramid());
});
