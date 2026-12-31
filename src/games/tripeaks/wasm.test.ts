import { describe } from 'vitest';
import { checkWasm } from '../../../test/check-wasm.ts';
import { tripeaks } from './rules.ts';

describe('tripeaks in WebAssembly', () => {
  checkWasm(tripeaks());
});
