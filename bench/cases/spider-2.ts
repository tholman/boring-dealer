import { spider } from '../../src/games/spider/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => spider({ suits: 2 }), maxStates: 24_000 } satisfies Case;
