// How to hand a position to wasm/src/forty_thieves.rs: as its load() reads it.

import type { Weights } from '../../game.ts';
import { putWeights, type WasmGame } from '../../search/wasm.ts';
import type { FortyThievesTuning } from './bits.ts';
import type { FortyThievesState } from './rules.ts';
import { BINARY } from './wasm-binary.ts';

export const fortyThievesWasm = ({ score: W, order: P }: FortyThievesTuning, weights: Weights): WasmGame<FortyThievesState> => ({
  binary: BINARY,
  how: 'beam',
  write({ cols, stock, stockLen, waste, wasteLen, height, suit }, put) {
    putWeights(weights, put);
    for (const w of [W.home, W.blocked, W.buried, W.seam, W.empty]) put(w);
    for (const p of [P.home, P.waste, P.stockHome, P.stockCol, P.whole, P.run, P.emptyWaste, P.empty]) put(p);
    for (let f = 0; f < 8; f++) {
      put(height[f] ?? 0);
      put(suit[f] ?? 0);
    }
    put(stockLen);
    for (let i = 0; i < stockLen; i++) put(stock[i]!);
    put(wasteLen);
    for (let i = 0; i < wasteLen; i++) put(waste[i]!);
    for (let c = 0; c < cols.len.length; c++) {
      const len = cols.len[c]!;
      put(len);
      for (let i = 0; i < len; i++) put(cols.at(c, i));
    }
  },
});
