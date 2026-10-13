import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./test/global-setup.ts'],
    // Every test file shares one test database, so files run one at a time.
    fileParallelism: false,
    testTimeout: 15_000,
  },
});
