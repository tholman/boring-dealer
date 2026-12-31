import { describe } from 'vitest';
import { checkWasm } from '../../../test/check-wasm.ts';
import { eightOff } from './rules.ts';

describe('eight-off in WebAssembly', () => {
  checkWasm(eightOff());
});
