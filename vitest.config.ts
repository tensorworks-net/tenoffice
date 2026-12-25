import { defineConfig } from 'vitest/config';

// Tests sit beside what they test (`*.test.ts`) and are quick. Tests that need the document corpus or a browser are
// in `test/` as `*.corpus.ts` and `*.browser.ts`, and run only when named: see docs/development.md.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    isolate: false,
    testTimeout: 20_000,
  },
});
