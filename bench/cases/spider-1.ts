import { spider } from '../../src/games/spider/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => spider({ suits: 1 }), maxStates: 40_000 } satisfies Case;
