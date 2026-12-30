// boring-dealer/kit: the parts games and searches are built from, for writing your own
// game or trying a faster part. Not settled: names and shapes may change.

// Cards, seeds, deals, layouts, steps.
export * from './cards/cards.ts';
export * from './cards/rng.ts';
export * from './cards/deck.ts';
export * from './cards/layout.ts';
export * from './cards/step.ts';

// A dealer for your game, and the searches behind it.
export { dealerFor } from './dealer.ts';
export { grade, Grader } from './grade.ts';
export type { Difficulty, Graded, GradeResult } from './grade.ts';
export { hint } from './hint.ts';
export { lastWinnable } from './last-winnable.ts';
export { candidateSeed, pick } from './pick.ts';
export type { Picked, PickOptions } from './pick.ts';
export { Solver, solve } from './search/solve.ts';
export type { SolveOptions, SolveResult } from './search/solve.ts';
export { tell } from './moves.ts';
export type { Move, StockRule } from './moves.ts';

// Readable games: the Game contract and the maths it is written with.
export type { Game, Weights } from './game.ts';
export type { Grading } from './grade.ts';
export * from './math/build.ts';
export * from './math/bounds.ts';
export * from './math/columns.ts';
export * from './math/hash.ts';
export * from './math/home.ts';
export * from './math/order.ts';
export { SeenSet } from './search/seen.ts';

// Packed games: the BitGame contract, cards as bits, and the search over them.
export type { BitGame } from './bit-game.ts';
export * from './bits/words.ts';
export * from './bits/lanes.ts';
export * from './bits/home.ts';
export * from './bits/links.ts';
export { EMPTY, KEY_WORDS, Piles, columnsKey } from './bits/piles.ts';
export * from './bits/ranks.ts';
export { Buckets } from './search/buckets.ts';
export { KeySet } from './search/keys.ts';
export { BitSearch } from './search/bit-search.ts';
export type { BitOutcome, PackedSearch, Queue, SearchParts, SearchType, Seen } from './search/bit-search.ts';
