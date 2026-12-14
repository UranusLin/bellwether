// Runs the full walkthrough on Stellar testnet and checks its outcomes.
// Not part of `pnpm test`; run it with `pnpm test:testnet`.
import { beforeAll, describe, expect, it } from 'vitest';
import { hash, rpc } from '@stellar/stellar-sdk';
import { toHex } from '@bellwether/signer';
import { OZ_ACCOUNT_WASM_HASH, PAYMENT_STROOPS, RPC_URL } from '../src/config.js';
import { runWalkthrough, type WalkthroughResult } from '../src/flow.js';

describe('walkthrough on testnet', () => {
  let result: WalkthroughResult;
  const lines: string[] = [];
  const server = new rpc.Server(RPC_URL);

  beforeAll(async () => {
    result = await runWalkthrough((line) => lines.push(line));
  });

  it('deploys accounts A and B from the unmodified OpenZeppelin v0.8.0 Wasm', async () => {
    for (const account of [result.a.account, result.b!.account]) {
      expect(toHex(hash(await server.getContractWasmByContractId(account)))).toBe(OZ_ACCOUNT_WASM_HASH);
    }
  });

  it('prints a hash, an explorer link and a fee for every transaction', () => {
    expect(result.rows.length).toBeGreaterThan(25);
    for (const row of result.rows) {
      expect(row.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.feeCharged).toBeGreaterThan(0n);
      expect(lines).toContain(`        https://stellar.expert/explorer/testnet/tx/${row.hash}`);
    }
  });

  it('steps 1–3: adds the ML-DSA rule next to the ed25519 rule and pays with ML-DSA alone', () => {
    expect(result.a.classicalRuleId).toBe(0);
    expect(result.a.mlDsaRuleId).toBe(1);
    expect(result.a.accountBalanceBefore - result.a.accountBalanceAfter).toBe(2n * PAYMENT_STROOPS);
    expect(result.a.recipientReceived).toBe(2n * PAYMENT_STROOPS);
  });

  it('step 4: pays with both keys under the hybrid rule, and ends with only that rule', () => {
    expect(result.b!.hybridPayments).toHaveLength(2);
    expect(result.b!.rulesAtEnd).toBe(1);
  });

  it('step 5: account A keeps only the ML-DSA rule', () => {
    expect(result.a.rulesAfterRetire).toBe(1);
  });

  it('step 6: mints, freezes, unfreezes and claws back through account A after the issuer is locked', async () => {
    expect(result.a.issuer!.holderBalances.map((h) => [h.after, h.balance, h.authorized])).toEqual([
      ['mint', 1000_0000000n, true],
      ['freeze', 1000_0000000n, false],
      ['unfreeze', 1000_0000000n, true],
      ['clawback', 750_0000000n, true],
    ]);
    const issuer = await server.getAccountEntry(result.asset!.issuer);
    expect(issuer.thresholds.value[0]).toBe(0); // master weight
    expect(issuer.signers).toEqual([]);
  });

  it('refuses each invalid authorization, and the failure reports the expected error', () => {
    const expected: Record<string, string> = {
      'the ML-DSA key cannot pay before its rule exists': 'Error(Contract, #3000)',
      'the ML-DSA key cannot use the ed25519 rule 0': 'Error(Contract, #3002)',
      'a corrupted ML-DSA signature': 'Error(Crypto, InvalidInput)',
      'the ed25519 key alone under the hybrid rule': 'Error(Contract, #3002)',
      'the ML-DSA key alone under the hybrid rule': 'Error(Contract, #3002)',
      'the ed25519 key alone under its old rule 0': 'Error(Contract, #3000)',
      'the ed25519 key under its old rule 0': 'Error(Contract, #3000)',
      'the ed25519 key under rule 1': 'Error(Contract, #3002)',
      'the locked issuer key tries to issue 1 BWFUND with a classic payment': 'txBadAuth',
    };
    expect(result.negativeChecks.map((c) => c.name).sort()).toEqual(Object.keys(expected).sort());
    for (const c of result.negativeChecks) expect(c.observed, c.name).toContain(expected[c.name]);
  });

  it('step 7: measures all five signing modes, with warm ML-DSA transfers under 100,000 stroops', () => {
    expect(result.costs!.map((c) => c.mode)).toEqual(['ed25519', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87', 'hybrid ed25519 + ML-DSA-65']);
    for (const c of result.costs!) expect(c.steady.feeCharged).toBeLessThan(100_000n);
  });
});
