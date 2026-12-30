// The build's last step: each game in dist gets its own copy of the search.
// The JavaScript engine tunes a function to the calls it sees, so when several
// games share one search, each runs slower. The source has one search; only
// dist has copies, alike to the byte, so they add next to nothing gzipped.
//
// It also stops if dist has files left over from an older build, which would
// be published too.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const dist = resolve(import.meta.dirname, '../dist');
for (const file of readdirSync(dist, { recursive: true, encoding: 'utf8' })) {
  if (!/\.(js|d\.ts)$/.test(file) || /^games.[^/\\]+.search\.js$/.test(file)) continue;
  if (!existsSync(join(dist, '../src', file.replace(/\.(js|d\.ts)$/, '.ts')))) throw new Error(`dist/${file} is from an older build: delete it`);
}
const search = readFileSync(join(dist, 'search/bit-search.js'), 'utf8').replaceAll("from './", "from '../../search/");
const shared = "from '../../search/bit-search.js'";

for (const game of readdirSync(join(dist, 'games'))) {
  const rules = join(dist, 'games', game, 'rules.js');
  if (!existsSync(rules)) continue;
  const code = readFileSync(rules, 'utf8');
  if (code.split(shared).length !== 2) throw new Error(`${game}: expected one import of the search`);
  writeFileSync(rules, code.replace(shared, "from './search.js'"));
  writeFileSync(join(dist, 'games', game, 'search.js'), search);
}
