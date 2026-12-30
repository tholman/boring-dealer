// How to hand a position to wasm/src/tripeaks.rs: as its load() reads it.

import type { WasmGame } from '../../search/wasm.ts';
import { NO_CARD } from '../../cards/cards.ts';
import type { TriPeaksState } from './rules.ts';
import { BINARY } from './wasm-binary.ts';

export const tripeaksWasm: WasmGame<TriPeaksState> = {
  binary: BINARY,
  how: 'best-first',
  write({ card, stock, stockLen, removed, wasteRank }, put) {
    put(wasteRank);
    put(stockLen);
    put(stock.length);
    stock.forEach((c) => put(c));
    card.forEach((c, i) => put(c === NO_CARD || removed & (1 << i) ? -1 : c));
  },
};
