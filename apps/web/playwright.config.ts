import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end test against real Stellar testnet. Not part of `pnpm test`;
 * run it with `pnpm web:e2e`, which builds the page first and serves the
 * production build with `vite preview`.
 *
 * E2E_BASE_URL=https://bellwether-pq.vercel.app runs the same tests against a
 * hosted copy instead; then no local server is started.
 */
const remote = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: 'e2e',
  timeout: 10 * 60 * 1000,
  expect: { timeout: 15_000 },
  retries: 0,
  reporter: [['list']],
  use: { baseURL: remote ?? 'http://localhost:4173', ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
  // `pnpm web:e2e` runs Chromium only; `pnpm --filter @bellwether/web e2e:all`
  // runs the same tests in Playwright's Firefox and WebKit builds too, one
  // engine after another (Friendbot rate-limits parallel sessions).
  workers: 1,
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1440, height: 900 } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: remote
    ? undefined
    : {
        command: 'pnpm exec vite preview --port 4173 --strictPort',
        url: 'http://localhost:4173',
        reuseExistingServer: false,
        timeout: 30_000,
      },
});
