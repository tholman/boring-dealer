import { canfield } from '../../src/games/canfield/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => canfield(), maxStates: 20_000 } satisfies Case;
