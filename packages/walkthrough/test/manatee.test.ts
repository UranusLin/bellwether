import { describe, expect, it } from 'vitest';
import { hash } from '@stellar/stellar-sdk';
import { PARAMETER_SETS, generateMlDsaKey, toHex } from '@bellwether/signer';
import { MANATEE_VERIFIER, MANATEE_VERIFIER_WASM_HASH, manateeKeyData, manateeSkipReason } from '../src/manatee.js';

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
});
