/**
 * Loads the production build, presses "Run all" and waits for every step to
 * succeed on Stellar testnet. Then checks the refusals, the rules read back
 * from the chain, the signature figure and one transaction through the RPC,
 * and saves screenshots (full page and first screen, idle, mid-run and after
 * the run, at 1440 and 375 px) to apps/web/screenshots/ (git-ignored).
 * Further tests drop a sendTransaction answer, block the RPC, take WebGL
 * away, ask for reduced motion and check the page at 375 px.
 */
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const SHOTS = fileURLToPath(new URL('../screenshots/', import.meta.url));
const STEPS = ['setup', 'create', 'add', 'pay', 'refuse', 'retire', 'hybrid'];

const entry = (page: Page, index: number) => page.locator('.entry').nth(index);

/** Records every Content-Security-Policy violation the page reports, in every engine. */
async function watchCsp(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => w.__csp.push(`${e.violatedDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`));
  });
}
const cspViolations = (page: Page) => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);

/** Stroops as XLM with all seven decimals, as the page formats them. */
const xlm7 = (stroops: number) => `${Math.trunc(stroops / 1e7)}.${String(stroops % 1e7).padStart(7, '0')} XLM`;

test('runs the whole story on testnet', async ({ page, browserName }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await watchCsp(page);
  // Playwright's screenshots inject a style element of their own, which the
  // CSP refuses (WebKit logs it); messages while a screenshot is taken are
  // not the page's.
  let shooting = false;
  page.on('console', (m) => {
    if (!shooting && /Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text());
  });
  const cspDuringShots: string[] = [];
  const shoot = async (path: string, fullPage = true) => {
    const before = (await cspViolations(page)).length;
    shooting = true;
    await page.screenshot({ path, fullPage });
    await page.waitForTimeout(300);
    shooting = false;
    // Violations caused by the screenshot's own style element are set aside the same way.
    cspDuringShots.push(...(await cspViolations(page)).slice(before));
  };

  await page.goto('/');
  const tag = browserName === 'chromium' ? '' : `-${browserName}`;
  const figure = page.locator('.sigfig');
  // The 3D figure loads after first paint; the page is usable before it does.
  await expect(figure).toHaveAttribute('data-mode', '3d');
  await expect(figure).toHaveAttribute('data-ml', 'fips');
  await expect(figure.getByRole('img')).toHaveAttribute('aria-label', /3,309 tiles/);
  await expect(page.locator('.scale')).toHaveCount(1); // the 2D to-scale figure is still on the page
  await page.waitForTimeout(600);
  await shoot(`${SHOTS}idle${tag}-1440.png`);
  await shoot(`${SHOTS}idle-first${tag}-1440.png`, false);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForTimeout(600);
  await shoot(`${SHOTS}idle${tag}-375.png`);
  await shoot(`${SHOTS}idle-first${tag}-375.png`, false);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', /connect-src https:\/\/soroban-testnet\.stellar\.org/);
  await expect(page.getByText('Nothing here is mocked')).toBeVisible();
  const runAll = page.getByRole('button', { name: 'Run all' });
  await expect(runAll).toBeInViewport(); // on the first screen
  await expect(runAll).toBeEnabled({ timeout: 30_000 });

  const started = Date.now();
  await runAll.click();

  // Mid-run: once step 3's ML-DSA signature is confirmed, the figure shows its bytes and names its transaction.
  await expect(figure).toHaveAttribute('data-ml', 'confirmed', { timeout: 6 * 60 * 1000 });
  await expect(figure.locator('.sigfig-source')).toContainText('of step 3, confirmed on testnet');
  const figureHash = (await figure.locator('.sigfig-source a.sigfig-hash').first().getAttribute('href'))!.split('/').pop()!;
  await page.waitForTimeout(2500);
  await shoot(`${SHOTS}mid-step3${tag}-1440.png`, false);

  // Step 6 on stage: its transactions are stamped one by one as they confirm.
  const live = entry(page, 6).locator('.live-tx:not(.is-pending)');
  await expect.poll(() => live.count(), { timeout: 6 * 60 * 1000, intervals: [500] }).toBeGreaterThanOrEqual(2);
  await expect(live.first().locator('.stamp-confirmed')).toBeVisible();
  await entry(page, 6).scrollIntoViewIfNeeded();
  await page.waitForTimeout(1300);
  await shoot(`${SHOTS}mid-step6${tag}-1440.png`, false);
  await page.evaluate(() => window.scrollTo(0, 0));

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

  // Refusals, with the decoded errors, shown without opening anything.
  const refuse = entry(page, 4);
  await expect(refuse.locator('.refusal')).toHaveCount(2);
  await expect(refuse.locator('.refusal').first()).toBeVisible();
  await expect(refuse).toContainText('Error(Crypto, InvalidInput)');
  await expect(refuse).toContainText('Error(Contract, #3002)');
  await expect(refuse).toContainText('UnvalidatedContext');
  await expect(refuse.locator('.stamp-refused')).toHaveCount(2);

  const retire = entry(page, 5);
  await expect(retire.locator('.refusal')).toHaveCount(2);
  await expect(retire).toContainText('Error(Contract, #3000)');
  await expect(retire).toContainText('ContextRuleNotFound');

  const hybrid = entry(page, 6);
  await expect(hybrid.locator('.refusal')).toHaveCount(3);
  await expect(hybrid.locator('.tx')).toHaveCount(5);
  await expect(hybrid.locator('.stamp-confirmed')).toHaveCount(5);

  // Rules read back from the chain after the last step.
  const a = page.getByRole('list', { name: 'Account A rules, read from the chain' });
  await expect(a.locator('.rule')).toHaveCount(1);
  await expect(a.locator('.rule')).toContainText('rule 1');
  await expect(a.locator('.rule')).toContainText('ML-DSA-65');
  // Rule 0 was read in an earlier step and is now gone: shown as removed.
  await expect(a.locator('.rule-gone')).toContainText('rule 0');
  await expect(a.locator('.rule-gone')).toContainText('Removed');
  const b = page.getByRole('list', { name: 'Account B rules, read from the chain' });
  await expect(b.locator('.signer')).toHaveCount(2);
  await expect(b.locator('.rule')).toContainText('both keys must sign');

  // Explorer links, and one transaction confirmed independently through the RPC.
  const links = page.locator('a.tx-hash');
  const hrefs = await links.evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).href));
  expect(hrefs.length).toBeGreaterThanOrEqual(10);
  for (const href of hrefs) expect(href).toMatch(/^https:\/\/stellar\.expert\/explorer\/testnet\/tx\/[0-9a-f]{64}$/);
  const payHash = (await entry(page, 3).locator('a.tx-hash').first().getAttribute('href'))!.split('/').pop()!;
  // The figure's mid-run signature is step 3's payment.
  expect(figureHash).toBe(payHash);
  const rpc = await page.request.post('https://soroban-testnet.stellar.org', {
    data: { jsonrpc: '2.0', id: 1, method: 'getTransaction', params: { hash: payHash } },
  });
  expect((await rpc.json()).result.status).toBe('SUCCESS');

  // Counted-up numbers end on the exact values.
  await page.waitForTimeout(1500);
  for (const n of await page.locator('.summary .num[data-value], .accounts-fees [data-value]').all()) {
    expect(await n.textContent()).toBe(xlm7(Number(await n.getAttribute('data-value'))));
  }

  console.log(`all ${STEPS.length} steps done in ${seconds} s; ${hrefs.length} transactions`);
  for (const [i, id] of STEPS.entries()) {
    const txs = await entry(page, i).locator('a.tx-hash').evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).href.split('/').pop()));
    console.log(`  ${i} ${id}: ${txs.join(' ') || '(no transactions)'}`);
  }

  // Screenshots of the finished run.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(1500);
  await shoot(`${SHOTS}run-first${tag}-1440.png`, false);
  await shoot(`${SHOTS}run${tag}-1440.png`);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByText('Session details').click();
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
  await shoot(`${SHOTS}run-first${tag}-375.png`, false);
  await shoot(`${SHOTS}run${tag}-375.png`);
  expect(errors).toEqual([]);
  const all = await cspViolations(page);
  expect(all.filter((v) => !cspDuringShots.includes(v))).toEqual([]);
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

test('without WebGL the 2D figure takes the 3D one’s place, with no error', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await watchCsp(page);
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, id: string, ...rest: unknown[]) {
      if (/webgl/i.test(id)) return null;
      return (original as (...a: unknown[]) => unknown).call(this, id, ...rest);
    } as typeof original;
  });
  const requested: string[] = [];
  page.on('request', (r) => requested.push(r.url()));
  await page.goto('/');
  const hero = page.locator('.hero');
  await expect(hero).toHaveAttribute('data-figure', 'fallback');
  await expect(hero.locator('.scale')).toBeVisible();
  await expect(hero.locator('.scale .bar-row')).toHaveCount(5);
  await expect(page.locator('.scale')).toHaveCount(1);
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run all' })).toBeEnabled({ timeout: 30_000 });
  expect(requested.filter((u) => /\/slabs-[^/]*\.js$/.test(u))).toEqual([]); // three.js never downloaded
  expect(errors).toEqual([]);
  expect(await cspViolations(page)).toEqual([]);
});

test('with reduced motion, final states are shown at once and anime.js is never loaded', async ({ page }) => {
  test.setTimeout(4 * 60 * 1000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await watchCsp(page);
  const requested: string[] = [];
  page.on('request', (r) => requested.push(r.url()));
  await page.goto('/');
  const figure = page.locator('.sigfig');
  await expect(figure).toHaveAttribute('data-mode', '3d');
  await expect(figure).toHaveAttribute('data-motion', 'static');
  // No CSS animation runs anywhere on the page.
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);

  // Step 0 on testnet: the moment it is done, its totals and stamps are final.
  await entry(page, 0).getByRole('button', { name: 'Run step' }).click();
  await expect(entry(page, 0)).toHaveAttribute('data-status', 'done', { timeout: 180_000 });
  const total = entry(page, 0).locator('.summary .num[data-value]');
  expect(await total.textContent()).toBe(xlm7(Number(await total.getAttribute('data-value'))));
  const fees = page.locator('.accounts-fees .num [data-value]');
  expect(await fees.textContent()).toBe(xlm7(Number(await fees.getAttribute('data-value'))));
  // Stamps are drawn in full: anime.js has not touched them.
  for (const path of await entry(page, 0).locator('.stamp [data-draw]').all()) expect(await path.getAttribute('style')).toBeNull();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  expect(requested.filter((u) => /\/motion-lib-[^/]*\.js$/.test(u))).toEqual([]);
  expect(await cspViolations(page)).toEqual([]);
});

test('the run button is on the first screen at common laptop and phone sizes', async ({ page }) => {
  for (const [width, height] of [
    [1366, 650],
    [1280, 720],
    [1440, 760],
    [375, 650],
    [390, 664],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Run all' }), `${width}x${height}`).toBeInViewport({ ratio: 1 });
  }
});

test('at 375 px nothing overflows sideways and the run button is on the first screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await expect(page.locator('.sigfig')).toHaveAttribute('data-mode', '3d');
  await expect(page.getByRole('button', { name: 'Run all' })).toBeInViewport();
  // Open every disclosure, then measure.
  for (const d of await page.locator('details').all()) await d.evaluate((el) => ((el as HTMLDetailsElement).open = true));
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  // Tap targets: buttons and summaries at least 24 px tall.
  for (const el of await page.locator('button:visible, summary:visible').all()) {
    expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(24);
  }
});
