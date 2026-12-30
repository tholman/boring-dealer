// How to hand a position to wasm/src/klondike.rs: as its load() reads it.

import type { Weights } from '../../game.ts';
import { putWeights, type WasmGame } from '../../search/wasm.ts';
import type { KlondikeScore, KlondikeState } from './rules.ts';
import { BINARY } from './wasm-binary.ts';

export const klondikeWasm = (draw: number, reverse: boolean, W: KlondikeScore, weights: Weights): WasmGame<KlondikeState> => ({
  binary: BINARY,
  how: 'beam',
  deep: true,
  write({ cols, home, talon, talonLen, drawn }, put) {
    put(draw);
    put(reverse ? 1 : 0);
    putWeights(weights, put);
    for (const w of [W.home, W.down, W.under, W.talon, W.next]) put(w);
    for (let suit = 0; suit < 4; suit++) put(home.count[suit]!);
    put(drawn);
    put(talonLen);
    for (let i = 0; i < talonLen; i++) put(talon[i]!);
    for (let c = 0; c < cols.len.length; c++) {
      const len = cols.len[c]!;
      put(len);
      put(cols.down[c]!);
      for (let i = 0; i < len; i++) put(cols.at(c, i));
    }
  },
});
