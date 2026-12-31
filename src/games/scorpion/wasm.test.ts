import { describe } from 'vitest';
import { checkWasm } from '../../../test/check-wasm.ts';
import { scorpion } from './rules.ts';

describe('scorpion in WebAssembly', () => {
  checkWasm(scorpion());
});
