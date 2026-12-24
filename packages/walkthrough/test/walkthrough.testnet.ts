// Runs the full walkthrough on Stellar testnet and checks its outcomes.
// Not part of `pnpm test`; run it with `pnpm test:testnet`.
import { beforeAll, describe, expect, it } from 'vitest';
import { hash, Networks, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { SimulationError, simulateRead, toHex, type Network } from '@bellwether/signer';
import { OZ_ACCOUNT_WASM_HASH, PAYMENT_STROOPS, RPC_URL } from '../src/config.js';
import { MANATEE_VERIFIER } from '../src/manatee.js';
import { runWalkthrough, type WalkthroughResult } from '../src/flow.js';

describe('walkthrough on testnet', () => {
  let result: WalkthroughResult;
  const lines: string[] = [];
  const server = new rpc.Server(RPC_URL);
  const network: Network = { server, networkPassphrase: Networks.TESTNET };
  /** A read-only call, simulated with the funded asset holder as source. */
  const read = (contract: string, method: string, args: xdr.ScVal[] = []) =>
    simulateRead(network, result.asset!.holder, contract, method, args).then(scValToNative);
  /** The rule's signers as [verifier, key data length, first key-data byte], or 'missing'. */
  const rule = async (account: string, id: number) => {
    try {
      const r = (await read(account, 'get_context_rule', [xdr.ScVal.scvU32(id)])) as { signers: [string, string, Uint8Array][] };
      return r.signers.map(([kind, verifier, keyData]) => [kind, verifier, keyData.length, keyData[0]]);
    } catch (e) {
      if (e instanceof SimulationError && e.includes('Error(Contract, #3000)')) return 'missing';
      throw e;
    }
  };

  beforeAll(async () => {
    result = await runWalkthrough((line) => lines.push(line));
  });

  it('deploys accounts A and B from the unmodified OpenZeppelin v0.8.0 Wasm', async () => {
    for (const account of [result.a.account, result.b!.account, ...(result.step8?.m ? [result.step8.m.account] : [])]) {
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

  it('step 4: pays with both keys under the hybrid rule, and ends with only that rule', async () => {
    expect(result.b!.hybridPayments).toHaveLength(2);
    expect(result.b!.rulesAtEnd).toBe(1);
    const b = result.b!.account;
    expect(await read(b, 'get_context_rules_count')).toBe(1);
    expect(await rule(b, 0)).toBe('missing');
    const signers = await rule(b, 1);
    expect(signers).toHaveLength(2);
    expect(signers).toContainEqual(['External', result.upstream.edVerifier, 32, expect.any(Number)]);
    expect(signers).toContainEqual(['External', result.verifier, 33, 65]);
  });

  it('step 5: account A keeps only the ML-DSA rule', async () => {
    expect(result.a.rulesAfterRetire).toBe(1);
    const a = result.a.account;
    expect(await read(a, 'get_context_rules_count')).toBe(1);
    expect(await rule(a, 0)).toBe('missing');
    expect(await rule(a, 1)).toEqual([['External', result.verifier, 33, 65]]);
  });

  it('step 6: mints, freezes, unfreezes and claws back through account A after the issuer is locked', async () => {
    expect(result.a.issuer!.holderBalances.map((h) => [h.after, h.balance, h.authorized])).toEqual([
      ['mint', 1000_0000000n, true],
      ['freeze', 1000_0000000n, false],
      ['unfreeze', 1000_0000000n, true],
      ['clawback', 750_0000000n, true],
    ]);
    expect(await read(result.asset!.sac, 'admin')).toBe(result.a.account);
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
      ...(result.step8?.m && {
        "a corrupted ML-DSA signature, on Manatee Wallet's verifier": 'Error(Crypto, InvalidInput)',
        "a signature under Bellwether's own context string, on Manatee Wallet's verifier": 'Error(Crypto, InvalidInput)',
      }),
    };
    expect(result.negativeChecks.map((c) => c.name).sort()).toEqual(Object.keys(expected).sort());
    for (const c of result.negativeChecks) expect(c.observed, c.name).toContain(expected[c.name]);
  });

  it('step 7: measures all five signing modes, with warm ML-DSA transfers under 100,000 stroops', () => {
    expect(result.costs!.map((c) => c.mode)).toEqual(['ed25519', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87', 'hybrid ed25519 + ML-DSA-65']);
    for (const c of result.costs!) expect(c.steady.feeCharged).toBeLessThan(100_000n);
  });

  it("step 8: pays through Manatee Wallet's verifier with each parameter set, or says why it was skipped", async () => {
    expect(result.step8!.error).toBeUndefined();
    const { m, costs } = result.step8!;
    if (m === undefined) {
      expect(lines.some((l) => l.startsWith('  skipped: ') && l.includes(MANATEE_VERIFIER))).toBe(true);
      expect(costs).toBeUndefined();
      return;
    }
    expect(await rule(m.account, 2)).toEqual([['External', MANATEE_VERIFIER, 35, expect.any(Number)]]);
    expect(costs!.map((c) => c.sigDataBytes)).toEqual([3732, 5261, 7219]);
    for (const c of costs!) expect(c.steady.feeCharged).toBeLessThan(100_000n);
  });
});
