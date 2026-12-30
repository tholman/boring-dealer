// How to hand a position to wasm/src/spider.rs: as its load() reads it.

import type { Weights } from '../../game.ts';
import { putWeights, type WasmGame } from '../../search/wasm.ts';
import type { SpiderScore, SpiderState } from './rules.ts';
import { BINARY } from './wasm-binary.ts';

export const spiderWasm = (suits: number, proofs: boolean, W: SpiderScore, weights: Weights): WasmGame<SpiderState> => ({
  binary: BINARY,
  how: weights.beam ? 'beam' : 'best-first',
  write({ cols, stock, stockLen, home }, put) {
    put(suits);
    put(proofs ? 1 : 0);
    put(stockLen);
    put(home);
    putWeights(weights, put);
    for (const w of [W.run, W.stock, ...W.down, W.desc, W.over, W.drop, W.same, W.empty, W.fill, W.king, W.long, W.hides]) put(w);
    for (let c = 0; c < cols.len.length; c++) {
      const len = cols.len[c]!;
      put(len);
      put(cols.down[c]!);
      for (let i = 0; i < len; i++) put(cols.at(c, i));
    }
    for (let i = 0; i < stockLen; i++) put(stock[i]!);
  },
});
