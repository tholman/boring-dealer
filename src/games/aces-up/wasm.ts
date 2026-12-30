// How to hand a position to wasm/src/aces_up.rs: as its load() reads it.

import type { WasmGame } from '../../search/wasm.ts';
import type { AcesUpState } from './rules.ts';
import { BINARY } from './wasm-binary.ts';

export const acesUpWasm = (greedy: boolean): WasmGame<AcesUpState> => ({
  binary: BINARY,
  how: 'depth-first',
  write({ cols, stock, stockLen }, put) {
    put(greedy ? 1 : 0);
    for (let c = 0; c < cols.len.length; c++) {
      const len = cols.len[c]!;
      put(len);
      for (let i = 0; i < len; i++) put(cols.at(c, i));
    }
    put(stockLen);
    for (let i = stockLen - 1; i >= 0; i--) put(stock[i]!);
  },
});
