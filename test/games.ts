// Every game the dealer has, in every form with its own rules or grading.
import type { Game } from '../src/game.ts';
import { acesUp, canfield, eightOff, blackHole, fortyThieves, freecell, golf, klondike, monteCarlo, pyramid, scorpion, spider, tripeaks, yukon } from '../src/games/index.ts';

export const GAMES: Record<string, () => Game> = {
  freecell: () => freecell(),
  'eight-off': () => eightOff(),
  'klondike-draw1': () => klondike({ draw: 1 }),
  'klondike-draw3': () => klondike({ draw: 3 }),
  'klondike-draw3-reverse': () => klondike({ draw: 3, reverse: true }),
  'spider-1': () => spider({ suits: 1 }),
  'spider-2': () => spider({ suits: 2 }),
  'spider-4': () => spider({ suits: 4 }),
  canfield: () => canfield(),
  yukon: () => yukon(),
  scorpion: () => scorpion(),
  'forty-thieves': () => fortyThieves(),
  tripeaks: () => tripeaks(),
  pyramid: () => pyramid(),
  'monte-carlo': () => monteCarlo(),
  golf: () => golf(),
  'aces-up': () => acesUp(),
  'black-hole': () => blackHole(),
};
