import { defineConfig } from 'vite';

// base './' so the built index.html loads its assets from file:// inside Electron.
export default defineConfig({
  base: './',
  // three.js (~540 kB) lives in its own chunk, loaded only when the 3D view opens.
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 700 },
  server: { port: 5173, watch: { ignored: ['**/release/**', '**/build/**'] } },
});
