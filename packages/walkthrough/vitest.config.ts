import { defineConfig } from 'vitest/config';

// Offline unit tests only. The testnet test has its own config.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'] },
});
