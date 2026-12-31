import { describe } from 'vitest';
import { checkWasm } from '../../../test/check-wasm.ts';
import { golf } from './rules.ts';

describe('golf in WebAssembly', () => {
  checkWasm(golf());
});
