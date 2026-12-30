// How to hand a position to wasm/src/eight_off.rs: as its load() reads it.

import type { WasmGame } from '../../search/wasm.ts';
import { NO_CARD } from '../../cards/cards.ts';
import type { EightOffState } from './rules.ts';
import { BINARY } from './wasm-binary.ts';

export const eightOffWasm: WasmGame<EightOffState> = {
  binary: BINARY,
  how: 'best-first',
  write({ cols, cells, home }, put) {
    for (let suit = 0; suit < 4; suit++) put(home.count[suit]!);
    cells.forEach((card) => put(card === NO_CARD ? -1 : card));
    for (let c = 0; c < cols.len.length; c++) {
      const len = cols.len[c]!;
      put(len);
      for (let i = 0; i < len; i++) put(cols.at(c, i));
    }
  },
};
