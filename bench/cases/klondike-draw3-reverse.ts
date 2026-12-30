import { klondike } from '../../src/games/klondike/rules.ts';
import type { Case } from '../bench.ts';

export default { game: () => klondike({ draw: 3, reverse: true }), maxStates: 20_000 } satisfies Case;
