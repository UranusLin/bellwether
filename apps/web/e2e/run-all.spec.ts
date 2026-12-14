/**
 * Loads the production build, presses "Run all" and waits for every step to
 * succeed on Stellar testnet. Then checks the refusals, the rules read back
 * from the chain and one transaction through the RPC, and saves full-page
 * screenshots, idle and after the run, to apps/web/screenshots/ (git-ignored).
 * Two more tests drop a sendTransaction answer and block the RPC.
 */
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const SHOTS = fileURLToPath(new URL('../screenshots/', import.meta.url));
const STEPS = ['setup', 'create', 'add', 'pay', 'refuse', 'retire', 'hybrid'];

const entry = (page: Page, index: number) => page.locator('.entry').nth(index);

test('runs the whole story on testnet', async ({ page, browserName }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Playwright's screenshots inject a style element of their own, which the
  // CSP refuses (WebKit logs it); messages while a screenshot is taken are
  // not the page's.
  let shooting = false;
  page.on('console', (m) => {
    if (!shooting && /Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text());
  });
  const shoot = async (path: string) => {
    shooting = true;
    await page.screenshot({ path, fullPage: true });
    await page.waitForTimeout(300);
    shooting = false;
  };

  await page.goto('/');
  // Idle screenshots, taken as soon as the page has loaded: the to-scale figure must already be drawn.
  const tag = browserName === 'chromium' ? '' : `-${browserName}`;
  await shoot(`${SHOTS}idle${tag}-1440.png`);
  await page.setViewportSize({ width: 375, height: 812 });
  await shoot(`${SHOTS}idle${tag}-375.png`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', /connect-src https:\/\/soroban-testnet\.stellar\.org/);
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

  // Screenshots of the finished run.
  await page.locator('.scale').scrollIntoViewIfNeeded();
  await page.waitForTimeout(2000);
  await shoot(`${SHOTS}run${tag}-1440.png`);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('button', { name: 'Show details' }).click();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await shoot(`${SHOTS}run${tag}-375.png`);
  expect(errors).toEqual([]);
});

test('a lost sendTransaction answer does not send the action twice', async ({ page }) => {
  let drop = false;
  let dropped = 0;
  await page.route('https://soroban-testnet.stellar.org/**', async (route) => {
    if (drop && dropped === 0 && (route.request().postData() ?? '').includes('"sendTransaction"')) {
      dropped++;
      await route.fetch(); // the transaction reaches testnet…
      return route.abort('connectionreset'); // …but its answer is lost
    }
    return route.continue();
  });

  await page.goto('/');
  for (const i of [0, 1]) {
    await entry(page, i).getByRole('button', { name: 'Run step' }).click();
    await expect(entry(page, i)).toHaveAttribute('data-status', 'done', { timeout: 120_000 });
  }
  drop = true;
  const add = entry(page, 2);
  await add.getByRole('button', { name: 'Run step' }).click();
  await expect(add).toHaveAttribute('data-status', /done|failed/, { timeout: 180_000 });
  if ((await add.getAttribute('data-status')) === 'failed') {
    await add.getByRole('button', { name: 'Run step again' }).click();
    await expect(add).toHaveAttribute('data-status', 'done', { timeout: 400_000 });
  }
  expect(dropped).toBe(1);
  await expect(add.locator('a.tx-hash')).toHaveCount(1);
  // Read back from the chain: rule 0 and rule 1, and no second ML-DSA rule.
  const rules = page.getByRole('list', { name: 'Account A rules, read from the chain' }).locator('.rule');
  await expect(rules).toHaveCount(2);
  await expect(rules.nth(1)).toContainText('rule 1');
});

test('an unreachable RPC is reported as such', async ({ page }) => {
  test.setTimeout(4 * 60 * 1000);
  await page.route('https://soroban-testnet.stellar.org/**', (route) => route.abort('internetdisconnected'));
  await page.route('https://friendbot.stellar.org/**', (route) => route.abort('internetdisconnected'));
  await page.goto('/');
  await entry(page, 0).getByRole('button', { name: 'Run step' }).click();
  await expect(entry(page, 0)).toHaveAttribute('data-status', 'failed', { timeout: 180_000 });
  await expect(entry(page, 0).locator('.entry-error')).toContainText('Could not reach Stellar testnet');
  await expect(entry(page, 0).locator('.entry-error')).not.toContainText('Account not found');
});
