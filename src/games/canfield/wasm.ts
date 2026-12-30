// How to hand a position to wasm/src/canfield.rs: as its load() reads it.

import type { Weights } from '../../game.ts';
import { putWeights, type WasmGame } from '../../search/wasm.ts';
import type { CanfieldScore, CanfieldState } from './rules.ts';
import { BINARY } from './wasm-binary.ts';

export const canfieldWasm = (W: CanfieldScore, weights: Weights): WasmGame<CanfieldState> => ({
  binary: BINARY,
  how: 'beam',
  deep: true,
  write({ base, cols, home, reserve, reserveLen, talon, talonLen, drawn }, put) {
    putWeights(weights, put);
    for (const w of [W.home, W.reserve, W.talon, W.next, W.under, W.second]) put(w);
    for (let suit = 0; suit < 4; suit++) put(home[suit]!);
    put(base);
    put(drawn);
    put(talonLen);
    for (let i = 0; i < talonLen; i++) put(talon[i]!);
    put(reserveLen);
    for (let i = 0; i < reserveLen; i++) put(reserve[i]!);
    for (let c = 0; c < cols.len.length; c++) {
      put(cols.len[c]!);
      for (let i = 0; i < cols.len[c]!; i++) put(cols.at(c, i));
    }
  },
});
