import { describe } from 'vitest';
import { checkWasm } from '../../../test/check-wasm.ts';
import { spider } from './rules.ts';

describe('spider in WebAssembly', () => {
  checkWasm(spider({ suits: 1 }));
  checkWasm(spider({ suits: 2 }));
  checkWasm(spider({ suits: 4 }));
  checkWasm(spider({ suits: 1, proofs: true }));
  checkWasm(spider({ suits: 2, proofs: true }));
  checkWasm(spider({ suits: 4, proofs: true }));
});
