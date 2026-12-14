/**
 * Loads the production build, presses "Run all" and waits for every step to
 * succeed on Stellar testnet. Then checks the refusals, the rules read back
 * from the chain and one transaction through the RPC, and saves full-page
 * screenshots to apps/web/screenshots/ (git-ignored).
 */
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const SHOTS = fileURLToPath(new URL('../screenshots/', import.meta.url));
const STEPS = ['setup', 'create', 'add', 'pay', 'refuse', 'retire', 'hybrid'];

const entry = (page: Page, index: number) => page.locator('.entry').nth(index);

test('runs the whole story on testnet', async ({ page, browserName }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/');
  await expect(page.getByText('Nothing here is mocked')).toBeVisible();
  const runAll = page.getByRole('button', { name: 'Run all' });
  await expect(runAll).toBeEnabled({ timeout: 30_000 });

  const started = Date.now();
  await runAll.click();

  // Wait for every entry to be done, failing at once if one stops.
  await expect
    .poll(
      async () => {
        const failed = page.locator('.entry[data-status="failed"]');
        if ((await failed.count()) > 0) {
          throw new Error(`a step failed: ${await failed.first().locator('.entry-error').innerText()}`);
        }
        return page.locator('.entry[data-status="done"]').count();
      },
      { timeout: 9 * 60 * 1000, intervals: [2000] },
    )
    .toBe(STEPS.length);
  const seconds = Math.round((Date.now() - started) / 1000);

  // Refusals, with the decoded errors.
  const refuse = entry(page, 4);
  await expect(refuse.locator('.refusal')).toHaveCount(2);
  await expect(refuse).toContainText('Error(Crypto, InvalidInput)');
  await expect(refuse).toContainText('Error(Contract, #3002)');
  await expect(refuse).toContainText('UnvalidatedContext');

  const retire = entry(page, 5);
  await expect(retire.locator('.refusal')).toHaveCount(2);
  await expect(retire).toContainText('Error(Contract, #3000)');
  await expect(retire).toContainText('ContextRuleNotFound');

  const hybrid = entry(page, 6);
  await expect(hybrid.locator('.refusal')).toHaveCount(3);
  await expect(hybrid.locator('.tx')).toHaveCount(5);

  // Rules read back from the chain after the last step.
  const a = page.getByRole('list', { name: 'Account A rules, read from the chain' });
  await expect(a.locator('.rule')).toHaveCount(1);
  await expect(a).toContainText('rule 1');
  await expect(a).toContainText('ML-DSA-65');
  const b = page.getByRole('list', { name: 'Account B rules, read from the chain' });
  await expect(b.locator('.signer')).toHaveCount(2);

  // Explorer links, and one transaction confirmed independently through the RPC.
  const links = page.locator('a.tx-hash');
  const hrefs = await links.evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).href));
  expect(hrefs.length).toBeGreaterThanOrEqual(10);
  for (const href of hrefs) expect(href).toMatch(/^https:\/\/stellar\.expert\/explorer\/testnet\/tx\/[0-9a-f]{64}$/);
  const payHash = (await entry(page, 3).locator('a.tx-hash').first().getAttribute('href'))!.split('/').pop()!;
  const rpc = await page.request.post('https://soroban-testnet.stellar.org', {
    data: { jsonrpc: '2.0', id: 1, method: 'getTransaction', params: { hash: payHash } },
  });
  expect((await rpc.json()).result.status).toBe('SUCCESS');

  console.log(`all ${STEPS.length} steps done in ${seconds} s; ${hrefs.length} transactions`);
  for (const [i, id] of STEPS.entries()) {
    const txs = await entry(page, i).locator('a.tx-hash').evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).href.split('/').pop()));
    console.log(`  ${i} ${id}: ${txs.join(' ') || '(no transactions)'}`);
  }
  expect(errors).toEqual([]);

  // Screenshots of the finished run.
  await page.locator('.scale').scrollIntoViewIfNeeded();
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${SHOTS}run${browserName === 'chromium' ? '' : `-${browserName}`}-1440.png`, fullPage: true });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('button', { name: 'Show details' }).click();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({ path: `${SHOTS}run${browserName === 'chromium' ? '' : `-${browserName}`}-375.png`, fullPage: true });
});
