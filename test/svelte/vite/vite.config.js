import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

// The package has nothing in it to be prepared. Without `exclude` Vite loads the page again whenever it comes to a new part of it.
export default defineConfig({ optimizeDeps: { exclude: ['@tensorworks-net/tenoffice'] }, plugins: [svelte()], build: { manifest: true } });
