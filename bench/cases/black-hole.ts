import { blackHole } from '../../src/games/black-hole/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => blackHole(), maxStates: 50_000 } satisfies Case;
