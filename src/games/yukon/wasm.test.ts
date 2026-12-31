import { describe } from 'vitest';
import { checkWasm } from '../../../test/check-wasm.ts';
import { yukon } from './rules.ts';

describe('yukon in WebAssembly', () => {
  checkWasm(yukon());
  checkWasm(yukon({ proofs: true }));
});
