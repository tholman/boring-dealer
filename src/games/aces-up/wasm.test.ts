import { describe } from 'vitest';
import { checkWasm } from '../../../test/check-wasm.ts';
import { acesUp } from './rules.ts';

describe('aces-up in WebAssembly', () => {
  checkWasm(acesUp());
  checkWasm(acesUp({ proofs: true }));
});
