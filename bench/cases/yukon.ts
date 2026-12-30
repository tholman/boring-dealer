import { yukon } from '../../src/games/yukon/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => yukon(), maxStates: 12_000 } satisfies Case;
