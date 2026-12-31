import { describe } from 'vitest';
import { checkWasm } from '../../../test/check-wasm.ts';
import { freecell } from './rules.ts';

describe('freecell in WebAssembly', () => {
  checkWasm(freecell());
  checkWasm(freecell({ cells: 2 }));
  checkWasm(freecell({ columns: 6 }));
});
