import { defineConfig } from 'vitest/config';

// Unit tests for the plan/3D geometry, importers and converters (pure TS, run in Node).
export default defineConfig({
  test: { include: ['src/**/__tests__/**/*.test.ts'], environment: 'node' },
});
