import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// The package has nothing in it to be prepared. Without `exclude` Vite loads the page again whenever it comes to a new part of it.
export default defineConfig({ optimizeDeps: { exclude: ['@tensorworks-net/tenoffice'] }, worker: { format: 'es' }, plugins: [sveltekit({ adapter: adapter() })] });
