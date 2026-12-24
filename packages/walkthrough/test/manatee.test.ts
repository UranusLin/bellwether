import { describe, expect, it } from 'vitest';
import { hash } from '@stellar/stellar-sdk';
import { PARAMETER_SETS, generateMlDsaKey, toHex } from '@bellwether/signer';
import { printCosts, type CostRow } from '../src/costs.js';
import { OrderedLog } from '../src/log.js';
import { MANATEE_VERIFIER, MANATEE_VERIFIER_WASM_HASH, lookupSkipReason, manateeKeyData, manateeSkipReason, runStep8, type StoryM } from '../src/manatee.js';

describe('step 8', () => {
  it.each(PARAMETER_SETS)('builds key data for ML-DSA-%i as Manatee publishes it: hash, version, parameter set, role', (set) => {
    const key = generateMlDsaKey(set);
    const param = { 44: '2c', 65: '41', 87: '57' }[set];
    expect(toHex(manateeKeyData(key))).toBe(`${toHex(hash(key.publicKey))}01${param}02`);
  });

  it('is skipped, with a reason, unless the verifier has the published code', () => {
    expect(manateeSkipReason(MANATEE_VERIFIER_WASM_HASH)).toBeUndefined();
    expect(manateeSkipReason(undefined)).toContain(`no contract at ${MANATEE_VERIFIER}`);
    expect(manateeSkipReason('ab'.repeat(32))).toContain(`has Wasm hash ${'ab'.repeat(32)}, not the published`);
  });

  it('is skipped, with a one-line reason, when the lookup fails in any way', async () => {
    expect(await lookupSkipReason(async () => MANATEE_VERIFIER_WASM_HASH)).toBeUndefined();
    expect(await lookupSkipReason(async () => undefined)).toContain('no contract at');
    for (const thrown of [new Error('HTTP 503\nupstream down'), { code: 503, message: 'HTTP 503' }]) {
      const reason = await lookupSkipReason(() => Promise.reject(thrown));
      expect(reason).toBe(`looking up the contract at ${MANATEE_VERIFIER} failed: HTTP 503`);
    }
  });
});

describe('a failure in step 8', () => {
  const fees = {
    parts: { instructions: 1n, readEntries: 1n, writeEntries: 1n, readBytes: 1n, writeBytes: 1n, historical: 1n, bandwidth: 1n },
    eventsAndReturn: 1n, rent: 1n, inclusion: 1n, feeCharged: 10n, partsMatch: true, ttl: [],
  } as unknown as CostRow['steadyFees'];
  const paid = { hash: 'ab', feeCharged: 10n, envelopeBytes: 1 } as CostRow['steady'];
  const own: CostRow = { mode: 'own mode', sigDataBytes: 1, first: paid, steady: paid, firstFees: fees, steadyFees: fees };
  const story = { account: 'C', payments: {} } as unknown as StoryM;

  it.each([
    ['in its transactions', () => Promise.reject(new Error('boom')), async () => []],
    ['in its cost rows', async () => story, () => Promise.reject(new Error('boom'))],
  ])('%s is printed after step 7 and returned, not thrown', async (_, run, measure) => {
    const lines: string[] = [];
    const log = new OrderedLog((line) => lines.push(line));
    const s7 = log.section('Step 7');
    const s8 = log.section('Step 8');
    const step8 = await runStep8(s8, run, measure);
    expect(step8).toEqual({ error: 'boom' });
    printCosts(s7, [own, ...(step8.costs ?? [])]);
    s7.finish();
    const table = lines.findIndex((l) => l.startsWith('  own mode'));
    expect(table).toBeGreaterThan(lines.indexOf('Step 7'));
    expect(lines.indexOf('Step 8')).toBeGreaterThan(table);
    expect(lines.at(-1)).toBe("  FAILED: step 8 (Manatee Wallet's verifier): boom");
  });
});
