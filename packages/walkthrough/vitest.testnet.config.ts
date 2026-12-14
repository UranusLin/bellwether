import { defineConfig } from 'vitest/config';

// `pnpm test:testnet`: runs the walkthrough against Stellar testnet.
export default defineConfig({
  test: {
    include: ['test/**/*.testnet.ts'],
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
