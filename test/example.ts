// What a deal looks like in the docs: cut short with `...`, and always real (readme.test.ts).
import type { Deal } from '../src/dealer.ts';
import type { Game } from '../src/game.ts';

const list = (items: readonly string[], most: number) => `[${[...items.slice(0, most), ...(items.length > most ? ['...'] : [])].join(', ')}]`;

export function example({ seed, table, solution }: Deal<Game>): string {
  const groups = Object.entries(table).map(([group, piles]) => {
    const cards = piles.map((pile) => list(pile.map((c) => `'${String(c)}'`), 4));
    return `    ${group}: ${list(cards, piles.every((pile) => pile.length === 0) ? 4 : 2)},`;
  });
  return ['{', `  seed: ${seed},`, '  table: {', ...groups, '  },', `  solution: [...], // ${solution.length} moves`, '}'].join('\n');
}
