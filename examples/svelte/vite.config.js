import { existsSync } from 'node:fs';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defaultClientConditions, defineConfig } from 'vite';

// Beside the sources of the library those are used, so that nothing has to be built first. Where the package is installed this is not needed.
const sources = existsSync(new URL('../../src/index.ts', import.meta.url)) && {
  resolve: { conditions: ['source', ...defaultClientConditions] },
  server: { fs: { allow: ['../..'] } },
};

export default defineConfig({
  plugins: [svelte()],
  // The package has nothing in it to be prepared. Without `exclude` Vite loads the page again whenever it comes to a new part of it.
  optimizeDeps: { exclude: ['@tensorworks-net/tenoffice'] },
  worker: { format: 'es' },                // the only one that can load its parts as they are needed
  ...sources,
});
