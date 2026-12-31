// Compiles wasm/ into src/games/<game>/wasm-binary.ts, a binary a game. Only
// needed after changing the Rust: the results are checked in, so nobody else
// needs Rust installed.
//   rustup target add wasm32-unknown-unknown
//   rustup component add clippy
//   npm run wasm [game ...]
//
// Each is first linted, built with extra checks and put through its wasm.test.ts.
// The real one is then made smaller by wasm-opt, which npx fetches, packed for
// src/search/unpack.ts, and tested as it is.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { unpack } from '../src/search/unpack.ts';

const root = resolve(import.meta.dirname, '..');
const games = join(root, 'src/games');
const all = readdirSync(games).filter((g) => existsSync(join(games, g, 'wasm.ts')));

/** As unpack() reads it: how many bytes there are, then those deflated, as text. */
function pack(binary: Buffer): string {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(binary.length);
  const packed = Buffer.concat([size, deflateRawSync(binary, { level: 9, memLevel: 9 })]).toString('base64');
  if (Buffer.compare(binary, unpack(packed)) !== 0) throw new Error('unpack() gives something else');
  return packed;
}

/** Builds with these features on, and puts the binary in the game's folder. Returns its size. The `checked` profile makes sure of every index too. */
function build(game: string, features: string, profile: 'release' | 'checked'): number {
  execFileSync('cargo', ['build', '--profile', profile, '--quiet', '--target', 'wasm32-unknown-unknown', '--features', features], {
    cwd: join(root, 'wasm'),
    stdio: 'inherit',
    // No paths of this machine in the binary.
    env: { ...process.env, RUSTFLAGS: `-C target-feature=+bulk-memory,+sign-ext --remap-path-prefix=${process.env.HOME}=. --remap-path-prefix=${root}=.` },
  });
  const file = join(root, 'wasm/target/wasm32-unknown-unknown', profile, 'dealer.wasm');
  if (profile === 'release') execFileSync('npx', ['--yes', '--package', 'binaryen@134.0.0', 'wasm-opt', '-O3', '--enable-bulk-memory', '--enable-sign-ext', '--enable-mutable-globals', '--enable-nontrapping-float-to-int', file, '-o', file], { stdio: 'inherit' });
  const binary = readFileSync(file);
  const packed = pack(binary);
  writeFileSync(join(games, game, 'wasm-binary.ts'), `// Made by \`npm run wasm\` from wasm/src. Don't edit.\nexport const BINARY: string =\n  '${packed}';\n`);
  return packed.length;
}

const picked = process.argv.length > 2 ? process.argv.slice(2) : all;
for (const game of picked) if (!all.includes(game)) throw new Error(`no game ${game}, only ${all.join(', ')}`);

/** Their binaries against the TypeScript, all games at once. */
function test(): void {
  try {
    execFileSync('npx', ['vitest', 'run', ...picked.map((game) => `src/games/${game}/wasm.test.ts`)], { cwd: root, stdio: 'pipe' });
  } catch (e) {
    process.exitCode = 1;
    console.error(`FAILED\n${(e as { stdout?: Buffer }).stdout ?? e}`);
  }
}

for (const game of picked) {
  execFileSync('cargo', ['clippy', '--quiet', '--target', 'wasm32-unknown-unknown', '--features', game, '--', '-D', 'warnings'], { cwd: join(root, 'wasm'), stdio: 'inherit' });
  build(game, `${game},check`, 'checked');
}
test();
for (const game of picked) console.log(`${game}: ${build(game, game, 'release')} bytes of text`);
test();
