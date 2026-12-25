import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  // 4218: next free port in the 42xx series the other local projects use.
  server: { port: 4218, strictPort: true },
  // three.js alone is over the default 500 kB.
  build: { target: 'es2023', chunkSizeWarningLimit: 900 },
  test: {
    testTimeout: 60_000,
    // Browser tests need the graphics card to themselves: after the others and one file at a time.
    projects: [
      { extends: true, test: { name: 'src', include: ['src/**/*.test.ts'], sequence: { groupOrder: 0 } } },
      { extends: true, test: { name: 'e2e', include: ['e2e/**/*.test.ts'], fileParallelism: false, sequence: { groupOrder: 1 } } },
    ],
  },
});
