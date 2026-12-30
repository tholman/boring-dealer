import { defineConfig } from 'vitest/config';

const src = (file: string) => new URL(`./src/${file}.ts`, import.meta.url).pathname;

export default defineConfig({
  // Tests of the package by its name (examples) run on the source.
  resolve: {
    alias: [
      { find: /^boring-dealer$/, replacement: src('index') },
      { find: /^boring-dealer\/(kit|worker)$/, replacement: src('$1') },
    ],
  },
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts', 'examples/**/*.test.ts'],
    // Some tests run real searches, seconds each when files run in parallel.
    testTimeout: 60_000,
  },
});
