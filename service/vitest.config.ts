import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 20_000,
    hookTimeout: 20_000,
    // Each test file starts its own in-memory DynamoDB and HTTP servers.
    fileParallelism: true,
  },
});
