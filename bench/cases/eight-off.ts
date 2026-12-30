import { eightOff } from '../../src/games/eight-off/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => eightOff(), maxStates: 20_000 } satisfies Case;
