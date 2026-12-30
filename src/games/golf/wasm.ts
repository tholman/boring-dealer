// How to hand a position to wasm/src/golf.rs: as its load() reads it.

import type { WasmGame } from '../../search/wasm.ts';
import type { GolfState } from './rules.ts';
import { BINARY } from './wasm-binary.ts';

export const golfWasm: WasmGame<GolfState> = {
  binary: BINARY,
  how: 'best-first',
  write({ cols, stock, stockLen, topRank }, put) {
    put(topRank);
    put(stockLen);
    put(stock.length);
    stock.forEach((c) => put(c));
    for (let c = 0; c < cols.len.length; c++) {
      const len = cols.len[c]!;
      put(len);
      for (let i = 0; i < len; i++) put(cols.at(c, i));
    }
  },
};
