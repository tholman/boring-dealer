import { golf } from '../../src/games/golf/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => golf(), maxStates: 100_000 } satisfies Case;
