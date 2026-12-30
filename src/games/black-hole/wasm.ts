// How to hand a position to wasm/src/black_hole.rs: as its load() reads it.

import type { WasmGame } from '../../search/wasm.ts';
import type { BlackHoleState } from './rules.ts';
import { BINARY } from './wasm-binary.ts';

export const blackHoleWasm: WasmGame<BlackHoleState> = {
  binary: BINARY,
  how: 'best-first',
  write({ cols, rank }, put) {
    put(rank);
    for (let c = 0; c < cols.len.length; c++) {
      const len = cols.len[c]!;
      put(len);
      for (let i = 0; i < len; i++) put(cols.at(c, i));
    }
  },
};
