import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts', 'tests/simulation/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/game/**/*.ts'],
      exclude: ['src/game/**/*.test.ts'],
      thresholds: {
        statements: 85,
        branches: 85,
        lines: 85,
        functions: 85,
      },
    },
  },
});
