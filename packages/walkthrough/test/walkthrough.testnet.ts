// Runs the walkthrough on Stellar testnet and checks its outcomes.
// Not part of `pnpm test`; run it with `pnpm test:testnet`.
import { beforeAll, describe, expect, it } from 'vitest';
import { hash, rpc } from '@stellar/stellar-sdk';
import { toHex } from '@bellwether/signer';
import { OZ_ACCOUNT_WASM_HASH, PAYMENT_STROOPS, RPC_URL } from '../src/config.js';
import { runWalkthrough, type WalkthroughResult } from '../src/flow.js';

describe('walkthrough on testnet', () => {
  let result: WalkthroughResult;
  const lines: string[] = [];

  beforeAll(async () => {
    result = await runWalkthrough((line) => lines.push(line));
  });

  it('runs steps 1 to 3', () => {
    expect(result.rows.length).toBeGreaterThanOrEqual(6);
  });

  it('deploys the account from the unmodified OpenZeppelin v0.8.0 Wasm', async () => {
    const wasm = await new rpc.Server(RPC_URL).getContractWasmByContractId(result.account);
    expect(toHex(hash(wasm))).toBe(OZ_ACCOUNT_WASM_HASH);
  });

  it('sends one successful transaction per step, each with a hash and a fee', () => {
    const steps = result.rows.map((r) => r.step);
    expect(steps.filter((s) => s.startsWith('1.'))).toHaveLength(1);
    expect(steps.filter((s) => s.startsWith('2.'))).toHaveLength(1);
    expect(steps.filter((s) => s.startsWith('3.'))).toHaveLength(2);
    for (const row of result.rows) {
      expect(row.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.feeCharged).toBeGreaterThan(0n);
      expect(lines).toContain(`        https://stellar.expert/explorer/testnet/tx/${row.hash}`);
    }
  });

  it('adds the ML-DSA key as a new rule next to the classical one', () => {
    expect(result.classicalRuleId).toBe(0);
    expect(result.mlDsaRuleId).toBe(1);
  });

  it('moves the payments out of the account', () => {
    expect(result.accountBalanceBefore - result.accountBalanceAfter).toBe(2n * PAYMENT_STROOPS);
    expect(result.recipientReceived).toBe(2n * PAYMENT_STROOPS);
  });

  it('refuses each invalid authorization with the expected host error', () => {
    expect(result.negativeChecks.map((c) => c.observed)).toEqual([
      'Error(Contract, #3000)', // ContextRuleNotFound: no ML-DSA rule yet
      'Error(Contract, #3002)', // UnvalidatedContext: ML-DSA key on the ed25519 rule
      'Error(Crypto, InvalidInput)', // ML-DSA verification failed
    ]);
  });

  it('keeps a warm ML-DSA payment cheap', () => {
    const warm = result.rows.find((r) => r.step.includes('steady state'));
    expect(warm?.feeCharged).toBeLessThan(100_000n);
  });
});
