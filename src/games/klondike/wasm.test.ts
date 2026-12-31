import { describe } from 'vitest';
import { checkWasm } from '../../../test/check-wasm.ts';
import { klondike } from './rules.ts';

describe('klondike in WebAssembly', () => {
  checkWasm(klondike({ draw: 1 }));
  checkWasm(klondike({ draw: 3 }));
  checkWasm(klondike({ draw: 3, reverse: true }));
  checkWasm(klondike({ draw: 1, reverse: true }));
});
