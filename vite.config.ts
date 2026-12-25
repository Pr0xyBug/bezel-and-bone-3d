import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';

// Relative base: the build is served from any folder (games.babzlabz.com/pale-ordinance/, an itch.io zip, a shell).
// `campaign build`, `serve` and `shoot` read this file and point @campaign/engine/kit3d at the engine that runs them.
export default defineConfig({
  base: './',
  plugins: [preact()],
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 2000 },
  server: { host: true },
  test: { environment: 'node', include: ['src/**/__tests__/**/*.test.ts', 'src/**/*.test.ts'] },
});
