import { spider } from '../../src/games/spider/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => spider({ suits: 4 }), maxStates: 200_000 } satisfies Case;
