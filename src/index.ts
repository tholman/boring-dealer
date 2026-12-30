// boring-dealer: deals solitaire games you can actually win.
//
//   import { klondike } from 'boring-dealer';
//   const dealer = klondike({ draw: 3 });
//   const deal = dealer.deal('hello'); // { seed, table, solution }
//   dealer.hint(deal.table)?.text;     // 'A♣ to the foundation'
//
// To run it in a worker: boring-dealer/worker. The parts to build a game
// of your own from: boring-dealer/kit.

import { dealerFor, type Dealer, type Table } from './dealer.ts';
import * as games from './games/index.ts';
import type { AcesUpGroup, AcesUpOptions } from './games/aces-up/rules.ts';
import type { BlackHoleGroup } from './games/black-hole/rules.ts';
import type { CanfieldGroup } from './games/canfield/rules.ts';
import type { EightOffGroup } from './games/eight-off/rules.ts';
import type { FortyThievesGroup } from './games/forty-thieves/rules.ts';
import type { FreeCellGroup, FreeCellOptions } from './games/freecell/rules.ts';
import type { GolfGroup } from './games/golf/rules.ts';
import type { KlondikeGroup, KlondikeOptions } from './games/klondike/rules.ts';
import type { MonteCarloGroup } from './games/monte-carlo/rules.ts';
import type { PyramidGroup } from './games/pyramid/rules.ts';
import type { ScorpionGroup } from './games/scorpion/rules.ts';
import type { SpiderGroup, SpiderOptions } from './games/spider/rules.ts';
import type { TriPeaksGroup } from './games/tripeaks/rules.ts';
import type { YukonGroup, YukonOptions } from './games/yukon/rules.ts';

export const klondike = (options?: KlondikeOptions): Dealer<KlondikeGroup> => dealerFor(games.klondike(options));
export const freecell = (options?: FreeCellOptions): Dealer<FreeCellGroup> => dealerFor(games.freecell(options));
export const eightOff = (): Dealer<EightOffGroup> => dealerFor(games.eightOff());
export const spider = (options?: SpiderOptions): Dealer<SpiderGroup> => dealerFor(games.spider(options));
export const yukon = (options?: YukonOptions): Dealer<YukonGroup> => dealerFor(games.yukon(options));
export const canfield = (): Dealer<CanfieldGroup> => dealerFor(games.canfield());
export const scorpion = (): Dealer<ScorpionGroup> => dealerFor(games.scorpion());
export const fortyThieves = (): Dealer<FortyThievesGroup> => dealerFor(games.fortyThieves());
export const tripeaks = (): Dealer<TriPeaksGroup> => dealerFor(games.tripeaks());
export const pyramid = (): Dealer<PyramidGroup> => dealerFor(games.pyramid());
export const monteCarlo = (): Dealer<MonteCarloGroup> => dealerFor(games.monteCarlo());
export const golf = (): Dealer<GolfGroup> => dealerFor(games.golf());
export const acesUp = (options?: AcesUpOptions): Dealer<AcesUpGroup> => dealerFor(games.acesUp(options));
export const blackHole = (): Dealer<BlackHoleGroup> => dealerFor(games.blackHole());

export type KlondikeTable = Table<KlondikeGroup>;
export type FreeCellTable = Table<FreeCellGroup>;
export type EightOffTable = Table<EightOffGroup>;
export type SpiderTable = Table<SpiderGroup>;
export type YukonTable = Table<YukonGroup>;
export type CanfieldTable = Table<CanfieldGroup>;
export type ScorpionTable = Table<ScorpionGroup>;
export type FortyThievesTable = Table<FortyThievesGroup>;
export type TriPeaksTable = Table<TriPeaksGroup>;
export type PyramidTable = Table<PyramidGroup>;
export type MonteCarloTable = Table<MonteCarloGroup>;
export type GolfTable = Table<GolfGroup>;
export type AcesUpTable = Table<AcesUpGroup>;
export type BlackHoleTable = Table<BlackHoleGroup>;
export type { AcesUpOptions, FreeCellOptions, KlondikeOptions, SpiderOptions, YukonOptions };

export { microsoft } from './games/freecell/microsoft.ts';
export { dealerFor } from './dealer.ts';
export type { Deal, Dealer, DealOptions, HintOptions, LastWinnable, Limit, OddsOptions, Result, Shuffled, SolveOptions, Table } from './dealer.ts';
export type { Seed } from './check.ts';
export type { Difficulty } from './grade.ts';
export type { Move, PileRef } from './moves.ts';
export type { Suit } from './cards/cards.ts';
export type { LayoutCard as TableCard } from './cards/layout.ts';
