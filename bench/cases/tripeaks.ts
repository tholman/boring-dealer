import { tripeaks } from '../../src/games/tripeaks/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => tripeaks(), maxStates: 30_000 } satisfies Case;
