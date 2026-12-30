// Every response the docs show is what the dealer says.
import { readFileSync } from 'node:fs';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import type { Dealer } from '../src/dealer.ts';
import type { Game } from '../src/game.ts';
import * as dealers from '../src/index.ts';
import { example } from './example.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

it('the README', () => {
  const readme = read('README.md');
  const dealer = dealers.klondike({ draw: 3 });
  const deal = dealer.deal('hello');
  const easy = dealer.deal('hello', { difficulty: 'easy' });
  const lost = dealer.shuffle(5).table;
  const last = dealer.lastWinnable([easy.table, lost])!;
  for (const said of [
    example(deal),
    `{ seed: ${easy.seed}, table: {...}, solution: [...], difficulty: '${easy.difficulty}' }`,
    inspect(dealer.hint(deal.table)),
    `{ result: '${dealer.solve(deal.table).result}', moves: [...], searched: ${dealer.solve(deal.table).searched} }`,
    `{ seed: ${dealer.shuffle('hello').seed}, table: {...} }`,
    `'${dealer.difficulty(easy.table)}'`,
    String(dealer.odds(easy.table)),
    `{ index: ${last.index}, moves: [...], proven: ${last.proven} }`,
  ]) expect(readme).toContain(`\`\`\`js\n${said}\n\`\`\``);
});

describe('the page of', () => {
  const { klondike, freecell, eightOff, spider, yukon, scorpion, fortyThieves, canfield, tripeaks, pyramid, golf, blackHole, acesUp, monteCarlo } = dealers;
  const pages = { klondike, freecell, 'eight-off': eightOff, spider, yukon, scorpion, 'forty-thieves': fortyThieves, canfield, tripeaks, pyramid, golf, 'black-hole': blackHole, 'aces-up': acesUp, 'monte-carlo': monteCarlo };
  it.each(Object.entries(pages))('%s', (page, make) => {
    const dealer = make() as unknown as Dealer<Game>;
    expect(read(`src/games/${page}/README.md`)).toContain(`\`\`\`js\n${example(dealer.deal('hello'))}\n\`\`\``);
  });
});
