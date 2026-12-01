import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig(({ mode }) => ({
  plugins: [svelte()],
  // Tests mount the real Svelte app in jsdom (test/webmcp.test.ts): use Svelte's browser build.
  resolve: mode === 'test' ? { conditions: ['browser'] } : undefined,
  test: { environment: 'jsdom', globals: true, include: ['test/**/*.test.ts', 'src/**/*.test.ts'] },
}));
