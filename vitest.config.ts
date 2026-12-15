import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const alias = { '@app/shared': resolve(import.meta.dirname, 'packages/shared/src/index.ts') };

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'unit',
          environment: 'node',
          include: ['packages/**/*.test.ts', 'functions/src/**/*.test.ts', 'apps/web/src/**/*.test.ts', 'scripts/**/*.test.ts'],
        },
      },
      {
        resolve: { alias },
        test: { name: 'rules', environment: 'node', include: ['tests/rules/**/*.test.ts'], fileParallelism: false, testTimeout: 30000 },
      },
      {
        resolve: { alias },
        test: { name: 'integration', environment: 'node', include: ['tests/integration/**/*.test.ts'], fileParallelism: false, testTimeout: 60000, hookTimeout: 60000 },
      },
    ],
  },
});
