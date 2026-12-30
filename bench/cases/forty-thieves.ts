import { fortyThieves } from '../../src/games/forty-thieves/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => fortyThieves(), maxStates: 30_000 } satisfies Case;
