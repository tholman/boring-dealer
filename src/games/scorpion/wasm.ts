// How to hand a position to wasm/src/scorpion.rs: as its load() reads it.

import type { WasmGame } from '../../search/wasm.ts';
import type { ScorpionState } from './rules.ts';
import { BINARY } from './wasm-binary.ts';

export const scorpionWasm: WasmGame<ScorpionState> = {
  binary: BINARY,
  how: 'depth-first',
  write({ cols, stock, stockLen }, put) {
    put(stockLen);
    for (let i = stockLen - 1; i >= 0; i--) put(stock[i]!);
    for (let c = 0; c < cols.len.length; c++) {
      const len = cols.len[c]!;
      put(len);
      put(cols.down[c]!);
      for (let i = 0; i < len; i++) put(cols.at(c, i));
    }
  },
};
