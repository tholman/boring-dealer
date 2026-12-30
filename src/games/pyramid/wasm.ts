// How to hand a position to wasm/src/pyramid.rs: as its load() reads it.

import { putWeights, type WasmGame } from '../../search/wasm.ts';
import type { Weights } from '../../game.ts';
import { NO_CARD } from '../../cards/cards.ts';
import type { PyramidState } from './rules.ts';
import { BINARY } from './wasm-binary.ts';

export const pyramidWasm = (weights: Weights): WasmGame<PyramidState> => ({
  binary: BINARY,
  how: 'best-first',
  write({ slots, mask, stock, stockLen, dealt, waste, wasteLen, inPlay }, put) {
    put(mask);
    slots.forEach((c) => put(c === NO_CARD ? -1 : c));
    for (let r = 0; r < 14; r++) put(inPlay[r] ?? 0);
    put(wasteLen);
    put(stockLen - dealt);
    for (let i = 0; i < wasteLen; i++) put(waste[i]!);
    for (let i = dealt; i < stockLen; i++) put(stock[i]!);
    putWeights(weights, put);
  },
});
