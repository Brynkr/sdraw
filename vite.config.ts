import { defineConfig } from 'vite';

// base './' so the built index.html loads its assets from file:// inside Electron.
export default defineConfig({
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
  server: { port: 5173, watch: { ignored: ['**/release/**', '**/build/**'] } },
});
