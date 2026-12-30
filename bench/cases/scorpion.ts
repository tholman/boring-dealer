import { scorpion } from '../../src/games/scorpion/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => scorpion(), maxStates: 10_000 } satisfies Case;
