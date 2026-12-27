import { configDefaults, defineConfig } from 'vitest/config';

// Tests sit beside what they test (`*.test.ts`) and are quick. Tests that need the document corpus or a browser are
// in `test/` as `*.corpus.ts` and `*.browser.ts`, and run only when named: see docs/development.md.
export default defineConfig({
  // The examples import the package by its name, which is the sources here.
  ssr: { resolve: { conditions: ['source'] } },
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // Keep the release suite separate even if a future fixture uses the unit-test suffix.
    exclude: [...configDefaults.exclude, 'test/interop/**'],
    isolate: false,
    setupFiles: ['test/setup.ts'],
    testTimeout: 20_000,
  },
});
