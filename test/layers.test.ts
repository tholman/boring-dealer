// Who may import whom, and no dead links in the docs.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');
const files = (folder: string, end: string) =>
  readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith(end) && !f.endsWith('.test.ts'))
    .map((f) => join(folder, f));

/** What a file really imports: types don't count, they are gone when it runs. */
const imports = (file: string) =>
  [...readFileSync(join(root, file), 'utf8').matchAll(/^(?:import|export) (?!type\b)[^;]*?from '(\.[^']+)';/gm)].map((m) => relative(root, join(root, dirname(file), m[1]!)));

describe('layers', () => {
  it.each([
    ['src/cards', /^src\/(cards\/|check\.ts)/],
    ['src/math', /^src\/(math|cards)\//],
    ['src/bits', /^src\/bits\//],
    ['src/search', /^src\/(search|cards|math|bits)\/|^src\/check\.ts/],
  ])('%s only uses what is below it', (folder, allowed) => {
    for (const file of files(folder, '.ts')) for (const used of imports(file)) expect(used, file).toMatch(allowed);
  });

  it('no game uses another game', () => {
    for (const file of files('src/games', '.ts')) {
      if (file.endsWith('index.ts')) continue;
      for (const used of imports(file)) if (used.startsWith('src/games/')) expect(dirname(used), file).toBe(dirname(file));
    }
  });

  it('every game has the same files, and a page of its own', () => {
    for (const game of readdirSync(join(root, 'src/games'), { withFileTypes: true })) {
      if (!game.isDirectory()) continue;
      for (const file of ['README.md', 'rules.ts', 'rules.test.ts', 'bits.ts', 'bits.test.ts', 'referee.test.ts', 'wasm.ts', 'wasm.test.ts', 'wasm-binary.ts']) expect(existsSync(join(root, 'src/games', game.name, file)), `${game.name}/${file}`).toBe(true);
      expect(readFileSync(join(root, 'README.md'), 'utf8')).toContain(`./src/games/${game.name}/README.md`);
    }
  });
});

describe('docs', () => {
  const slug = (heading: string) => heading.toLowerCase().replace(/[^\w\- ]/g, '').replaceAll(' ', '-');
  const docs = ['README.md', ...files('src', '.md')];

  it.each(docs)('%s: every link goes somewhere', (doc) => {
    for (const [, path, anchor] of readFileSync(join(root, doc), 'utf8').matchAll(/\]\((\.[^)#]*)?(?:#([^)]*))?\)/g)) {
      const target = path ? join(root, dirname(doc), path) : join(root, doc);
      expect(existsSync(target), `${doc} -> ${path}`).toBe(true);
      if (anchor) expect([...readFileSync(target, 'utf8').matchAll(/^#+ (.*)$/gm)].map((m) => slug(m[1]!)), `${doc} -> #${anchor}`).toContain(anchor);
    }
  });
});
