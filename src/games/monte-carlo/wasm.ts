// How to hand a position to wasm/src/monte_carlo.rs: as its load() reads it.

import { NO_CARD, RANK } from '../../cards/cards.ts';
import type { Weights } from '../../game.ts';
import { putWeights, type WasmGame } from '../../search/wasm.ts';
import type { MonteCarloScore, MonteCarloState } from './rules.ts';
import { BINARY } from './wasm-binary.ts';

export const monteCarloWasm = (W: MonteCarloScore, weights: Weights): WasmGame<MonteCarloState> => ({
  binary: BINARY,
  how: weights.beam ? 'beam' : 'best-first',
  write({ grid, stock, stockLen, left, any }, put) {
    putWeights(weights, put);
    for (const w of [W.left, W.pair, W.hole]) put(w);
    put(grid.reduce((full, c, i) => (c === NO_CARD ? full : full | (1 << i)), 0));
    put(Number(any));
    put(left);
    for (const c of grid) if (c !== NO_CARD) put(RANK[c]!);
    for (let i = stockLen - 1; i >= 0; i--) put(RANK[stock[i]!]!);
  },
});
