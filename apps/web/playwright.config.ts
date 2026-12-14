import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end test against real Stellar testnet. Not part of `pnpm test`;
 * run it with `pnpm web:e2e`, which builds the page first and serves the
 * production build with `vite preview`.
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 10 * 60 * 1000,
  expect: { timeout: 15_000 },
  retries: 0,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:4173', ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: 'pnpm exec vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
