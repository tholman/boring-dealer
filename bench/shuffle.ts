// Is the shuffle fair, and does every seed deal something new?
//   node bench/shuffle.ts [deals = 5000000]
//
// Fair: each card should turn up in each place equally often, and so should each
// card right after each other card. Chi-squared adds up how far off the counts
// are; a fair shuffle lands near its degrees of freedom, so the score printed,
// how many standard deviations it is off by, should be between -4 and 4.
//
// New: two different deals have one card in the same place on average. Seeds next
// to each other, or a step of deal()'s walk apart, shouldn't have more.
import { shuffle } from '../src/cards/rng.ts';
import { candidateSeed } from '../src/pick.ts';

declare const process: { argv: string[] };
declare const console: { log(...args: unknown[]): void };

const N = 52;
const deals = Number(process.argv[2] ?? 5_000_000);
const pack = Array.from({ length: N }, (_, i) => i);
const places = new Uint32Array(N * N);
const pairs = new Uint32Array(N * N);
const seen = new BigUint64Array(deals);
const half = new Uint32Array(seen.buffer);

// Seeds in a row, as people use them: 1, 2, 3...
for (let seed = 0; seed < deals; seed++) {
  const cards = shuffle(pack, seed);
  let [a, b] = [0x811c9dc5, 0x9e3779b9];
  for (let i = 0; i < N; i++) {
    const c = cards[i]!;
    places[i * N + c]!++;
    if (i > 0) pairs[cards[i - 1]! * N + c]!++;
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ (c + 1), 0x5bd1e995);
    b ^= b >>> 15;
  }
  half[seed * 2] = a;
  half[seed * 2 + 1] = b;
}

function score(counts: Uint32Array, expected: number, freedom: number, skip: (i: number) => boolean = () => false): string {
  let chi = 0;
  counts.forEach((n, i) => {
    if (!skip(i)) chi += (n - expected) ** 2 / expected;
  });
  return ((chi - freedom) / Math.sqrt(2 * freedom)).toFixed(2);
}

seen.sort();
let same = 0;
for (let i = 1; i < deals; i++) if (seen[i] === seen[i - 1]) same++;

console.log(`${deals} deals`);
console.log(`each card in each place    ${score(places, deals / N, (N - 1) ** 2)}`);
// 52 x 52 pairs less a card after itself, and the counts of each row and column are nearly fixed.
console.log(`each card after each other ${score(pairs, (deals * (N - 1)) / (N * (N - 1)), N * (N - 1) - 2 * N + 1, (i) => i % (N + 1) === 0)}`);
console.log(`seeds that dealt a repeat  ${same}`);

const tries = Math.min(deals, 300_000);
for (const [name, other] of [['next to each other', (s: number) => s + 1], ["a step of deal()'s walk apart", (s: number) => candidateSeed(s, 1)], ['one bit apart', (s: number) => (s ^ (1 << (s % 32))) >>> 0]] as const) {
  let alike = 0;
  let most = 0;
  for (let i = 0; i < tries; i++) {
    const seed = Math.imul(i, 0x9e3779b1) >>> 0;
    const [a, b] = [shuffle(pack, seed), shuffle(pack, other(seed) >>> 0)];
    let n = 0;
    for (let j = 0; j < N; j++) if (a[j] === b[j]) n++;
    alike += n;
    if (n > most) most = n;
  }
  console.log(`cards in the same place, seeds ${name}: ${(alike / tries).toFixed(3)} on average (1 is fair), ${most} at most`);
}
