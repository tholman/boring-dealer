import { acesUp } from '../../src/games/aces-up/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => acesUp(), maxStates: 10_000 } satisfies Case;
