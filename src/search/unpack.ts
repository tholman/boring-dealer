// Unpacks a game's binary. scripts/wasm.ts deflates each one before it is
// stored as text, which takes a quarter off what a page loads. Browsers can
// unpack too, but only with an `await`, and a deal doesn't wait.

declare const atob: (text: string) => string;

/** Extra bits of each length and distance, and where each starts (RFC 1951, 3.2.5). */
const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCE_BITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const starts = (bits: readonly number[], first: number) => bits.map((b) => (first += 1 << b) - (1 << b));
const LENGTHS = starts(LENGTH_BITS, 3);
LENGTHS[28] = 258;
const DISTANCES = starts(DISTANCE_BITS, 1);
/** The order the lengths of the code for the codes come in. */
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** A Huffman code: how many symbols have each length, and the symbols in order. */
interface Code {
  count: Uint16Array;
  symbols: number[];
}

function codeOf(lengths: readonly number[]): Code {
  const count = new Uint16Array(16);
  for (const n of lengths) count[n]!++;
  count[0] = 0;
  const symbols = lengths.map((_, s) => s).filter((s) => lengths[s]! > 0).sort((a, b) => lengths[a]! - lengths[b]! || a - b);
  return { count, symbols };
}

/** The bytes in `text`: base64 of their number (4 bytes, lowest first), then of them deflated, in blocks with codes of their own. */
export function unpack(text: string): Uint8Array {
  const from = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const out = new Uint8Array(from[0]! | (from[1]! << 8) | (from[2]! << 16));
  let at = 32; // in bits
  let n = 0;

  const bits = (count: number): number => {
    let x = 0;
    for (let i = 0; i < count; i++, at++) x |= ((from[at >> 3]! >> (at & 7)) & 1) << i;
    return x;
  };
  const symbol = ({ count, symbols }: Code): number => {
    let code = 0;
    let index = 0;
    for (let length = 1; length < 16; length++) {
      code = (code << 1) | ((from[at >> 3]! >> (at & 7)) & 1);
      at++;
      const here = count[length]!;
      if (code < here) return symbols[index + code]!;
      code -= here;
      index += here;
    }
    throw new Error('not a packed binary');
  };

  for (let last = 0; !last; ) {
    last = bits(1);
    if (bits(2) !== 2) throw new Error('not a packed binary');
    const literals = bits(5) + 257;
    const total = literals + bits(5) + 1;
    const first = Array.from({ length: 19 }, () => 0);
    for (let i = 0, most = bits(4) + 4; i < most; i++) first[ORDER[i]!] = bits(3);
    const code = codeOf(first);
    const lengths: number[] = [];
    while (lengths.length < total) {
      const s = symbol(code);
      if (s < 16) lengths.push(s);
      else {
        const again = s === 16 ? lengths.at(-1)! : 0;
        for (let k = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); k > 0; k--) lengths.push(again);
      }
    }
    const literal = codeOf(lengths.slice(0, literals));
    const distance = codeOf(lengths.slice(literals));
    for (let s; (s = symbol(literal)) !== 256; ) {
      if (s < 256) out[n++] = s;
      else {
        const end = n + LENGTHS[s - 257]! + bits(LENGTH_BITS[s - 257]!);
        const d = symbol(distance);
        const back = DISTANCES[d]! + bits(DISTANCE_BITS[d]!);
        for (; n < end; n++) out[n] = out[n - back]!;
      }
    }
  }
  return out;
}
