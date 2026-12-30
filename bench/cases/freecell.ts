import { freecell } from '../../src/games/freecell/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => freecell(), maxStates: 20_000 } satisfies Case;
