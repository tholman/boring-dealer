import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts', 'examples/**/*.test.ts'],
    // Some tests run real searches, seconds each when files run in parallel.
    testTimeout: 60_000,
    // Node runs our TypeScript as it is. Vitest's own way turns every import into a getter, a third slower here.
    experimental: { viteModuleRunner: false },
    // The examples import the package by its name: this makes that the source, not dist.
    execArgv: ['--conditions=dealer-source'],
  },
});
