// How to hand a position to wasm/src/yukon.rs: as its load() reads it.

import type { Weights } from '../../game.ts';
import { putWeights, type WasmGame } from '../../search/wasm.ts';
import type { YukonScore, YukonState } from './rules.ts';
import { BINARY } from './wasm-binary.ts';

export const yukonWasm = (proofs: boolean, W: YukonScore, weights: Weights): WasmGame<YukonState> => ({
  binary: BINARY,
  how: proofs ? 'depth-first' : 'beam',
  write({ cols }, put) {
    put(proofs ? 1 : 0);
    putWeights(weights, put);
    for (const w of [W.down, W.under, W.pair, W.king]) put(w);
    for (let c = 0; c < cols.len.length; c++) {
      const len = cols.len[c]!;
      put(len);
      put(cols.down[c]!);
      for (let i = 0; i < len; i++) put(cols.at(c, i));
    }
  },
});
