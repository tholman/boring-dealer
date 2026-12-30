import { pyramid } from '../../src/games/pyramid/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => pyramid(), maxStates: 2_000 } satisfies Case;
