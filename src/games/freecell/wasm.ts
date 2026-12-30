// How to hand a position to wasm/src/freecell.rs: as its load() reads it.

import type { Weights } from '../../game.ts';
import { putWeights, type WasmGame } from '../../search/wasm.ts';
import { NO_CARD } from '../../cards/cards.ts';
import type { FreeCellScore, FreeCellState } from './rules.ts';
import { BINARY } from './wasm-binary.ts';

export const freecellWasm = (cellCount: number, columns: number, W: FreeCellScore, weights: Weights): WasmGame<FreeCellState> => ({
  binary: BINARY,
  how: 'best-first',
  write({ cols, cells, home }, put) {
    put(cellCount);
    put(columns);
    for (const w of [W.home, W.above, W.over, W.cell, W.empty, W.pair, W.king]) put(w);
    putWeights(weights, put);
    for (let suit = 0; suit < 4; suit++) put(home.count[suit]!);
    for (let i = 0; i < cellCount; i++) put(cells[i] === NO_CARD ? -1 : cells[i]!);
    for (let c = 0; c < columns; c++) {
      const len = cols.len[c]!;
      put(len);
      for (let i = 0; i < len; i++) put(cols.at(c, i));
    }
  },
});
