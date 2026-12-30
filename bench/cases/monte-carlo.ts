import { monteCarlo } from '../../src/games/monte-carlo/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => monteCarlo(), maxStates: 20_000 } satisfies Case;
