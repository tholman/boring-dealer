// Runs a game's search in WebAssembly (wasm/src, in Rust): the same answers as
// BitSearch, only faster. Each game brings its own small binary, as text inside
// the JavaScript, so there is no file to serve and a page loads only the games
// it uses. Where there is no WebAssembly, or a page's security rules forbid it,
// or a position doesn't fit, BitSearch does the search instead.

import type { BitGame } from '../bit-game.ts';
import type { Weights } from '../game.ts';
import { late, SLICE } from './budget.ts';
import type { How } from './how.ts';
import type { BitOutcome, PackedSearch, SearchParts, SearchType } from './bit-search.ts';
import { unpack } from './unpack.ts';

/** What a game says to search in WebAssembly. */
export interface WasmGame<S> {
  /** The binary, packed as text: made by `npm run wasm`. */
  readonly binary: string;
  /** The way it searches. */
  readonly how: How;
  /** Depth-first too: DEEP in its Rust. BitSearch does any other way. */
  readonly deep?: boolean;
  /** Writes `s` as the Rust game's load() reads it, a number at a time. */
  write(s: S, put: (n: number) => void): void;
}

/** What wasm/src/lib.rs exports. */
interface Wasm {
  readonly memory: { readonly buffer: ArrayBuffer };
  /** Where to write a position, and how many numbers fit. */
  input(): number;
  inputLength(): number;
  /** An index into OUTCOMES. A `slice` that isn't 0 asks late() every so many positions. `swaps` is SearchParts'; 0 for none. */
  run(maxStates: number, slice: number, deep: boolean, swaps: number): number;
  /** Grader's wins(), or -1 when the position doesn't fit. */
  plays(plays: number, easy: number, medium: number): number;
  states(): number;
  path(): number;
  pathLength(): number;
}
const OUTCOMES: readonly (BitOutcome | 'unfit')[] = ['solved', 'exhausted', 'gave-up', 'unfit', 'lost'];

// In every browser and in Node, but not in the ES2022 types this is built on.
declare const WebAssembly: { Module: new (bytes: Uint8Array) => object; Instance: new (module: object, imports: object) => { exports: unknown } };

/** Every binary started so far: one is enough for all dealers of a game. Null where it can't run. */
const started = new Map<string, Wasm | null>();

export function startWasm(binary: string): Wasm | null {
  let wasm = started.get(binary);
  if (wasm === undefined) {
    try {
      wasm = new WebAssembly.Instance(new WebAssembly.Module(unpack(binary)), { js: { late } }).exports as Wasm;
    } catch {
      wasm = null; // too old, or not allowed on this page
    }
    started.set(binary, wasm);
  }
  return wasm;
}

/** The game's search in WebAssembly; `Plain` does what that can't. */
export function inWasm<S>({ binary, how: its, deep, write }: WasmGame<S>, Plain: SearchType<S>): SearchType<S> {
  return class implements PackedSearch<S> {
    path: ArrayLike<number> = [];
    length = 0;
    states = 0;
    private plain: PackedSearch<S> | undefined;
    private readonly make: () => PackedSearch<S>;
    private readonly swaps: (() => number) | undefined;

    constructor(g: BitGame<S>, maxMoves: number, parts?: SearchParts<S>) {
      this.make = () => new Plain(g, maxMoves, parts);
      this.swaps = parts?.swaps;
    }

    /** Hands the position over. False when it doesn't fit. */
    private enter(wasm: Wasm, s: S): boolean {
      const input = new Int32Array(wasm.memory.buffer, wasm.input(), wasm.inputLength());
      let n = 0;
      write(s, (x) => (input[n++] = x));
      return n <= input.length;
    }

    plays(s: S, plays: number, easy: number, medium: number): number | undefined {
      const wasm = startWasm(binary);
      const won = wasm && plays < 2 ** 31 && this.enter(wasm, s) ? wasm.plays(plays, easy, medium) : -1;
      return won < 0 ? undefined : won;
    }

    run(s: S, maxStates: number, how: How, timed = false): BitOutcome | 'unfit' {
      const wasm = (how === its || (deep && how === 'depth-first')) && maxStates < 2 ** 31 ? startWasm(binary) : null;
      if (wasm) {
        const outcome = this.enter(wasm, s) ? OUTCOMES[wasm.run(maxStates, timed ? SLICE : 0, how !== its, this.swaps?.() ?? 0)]! : 'unfit';
        if (outcome !== 'unfit') {
          this.states = wasm.states();
          this.length = wasm.pathLength();
          this.path = new Uint32Array(wasm.memory.buffer, wasm.path(), this.length).slice();
          return outcome;
        }
      }
      this.plain ??= this.make();
      const outcome = this.plain.run(s, maxStates, how, timed);
      ({ path: this.path, length: this.length, states: this.states } = this.plain);
      return outcome;
    }
  };
}

const NO_GLOOM = { at: 0, score: 0, most: 0 };

/** How the search is to go, as Weights::read() takes it, in search.rs. */
export function putWeights({ depth, beam = 0, tries = 1, shake = 0, patience = 0, doubt = 0, worn = 0, brief = 0, mood = 0, back = 0, glooms = [] }: Weights, put: (x: number) => void): void {
  for (const x of [depth, beam, tries, shake, patience, doubt, worn, brief, mood, back]) put(x);
  for (const { at, score, most } of [...glooms, NO_GLOOM, NO_GLOOM].slice(0, 2)) for (const x of [at, score, most]) put(x);
}
