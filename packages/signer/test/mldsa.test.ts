import { describe, expect, it } from 'vitest';
import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  KEY_DATA_LENGTH,
  MLDSA_CONTEXT,
  PARAMETER_SETS,
  exportMlDsaKey,
  generateMlDsaKey,
  importMlDsaKey,
  keyData,
  parameterSetOfPublicKey,
  parameterSetOfSecretKey,
  signDigest,
  sizes,
  verifySigData,
  type ParameterSet,
} from '../src/index.js';

const NOBLE = { 44: ml_dsa44, 65: ml_dsa65, 87: ml_dsa87 } as const;

// FIPS 204 sizes, as listed in the README and in the verifier contract.
const EXPECTED: Record<ParameterSet, { publicKey: number; signature: number; sigData: number }> = {
  44: { publicKey: 1312, signature: 2420, sigData: 3732 },
  65: { publicKey: 1952, signature: 3309, sigData: 5261 },
  87: { publicKey: 2592, signature: 4627, sigData: 7219 },
};

const digest = Uint8Array.from({ length: 32 }, (_, i) => i);

describe.each(PARAMETER_SETS)('ML-DSA-%i', (set) => {
  const key = generateMlDsaKey(set, new Uint8Array(32).fill(set));

  it('has the FIPS 204 sizes', () => {
    expect(sizes(set)).toMatchObject(EXPECTED[set]);
    expect(key.publicKey.length).toBe(EXPECTED[set].publicKey);
  });

  it('builds key data as tag ‖ sha256(public key)', () => {
    const kd = keyData(key.publicKey, set);
    expect(kd.length).toBe(KEY_DATA_LENGTH);
    expect(kd[0]).toBe(set);
    expect(kd.subarray(1)).toEqual(sha256(key.publicKey));
  });

  it('rejects a public key of another parameter set', () => {
    const other = set === 44 ? 65 : 44;
    expect(() => keyData(key.publicKey, other)).toThrow();
  });

  it('signs a digest as public key ‖ signature, under the Bellwether context', () => {
    const sigData = signDigest(key.secretKey, digest);
    expect(sigData.length).toBe(EXPECTED[set].sigData);
    expect(sigData.subarray(0, EXPECTED[set].publicKey)).toEqual(key.publicKey);
    const signature = sigData.subarray(EXPECTED[set].publicKey);
    expect(signature.length).toBe(EXPECTED[set].signature);

    // Pure ML-DSA with the context string: noble verifies it with the same
    // context, and not with an empty context or as the internal (mu) form.
    const dsa = NOBLE[set];
    expect(dsa.verify(signature, digest, key.publicKey, { context: MLDSA_CONTEXT })).toBe(true);
    expect(dsa.verify(signature, digest, key.publicKey)).toBe(false);
    expect(dsa.internal.verify(signature, digest, key.publicKey)).toBe(false);
  });

  it('signs under another context string when given one, and only under that one', () => {
    const context = new TextEncoder().encode('another-verifier/v1');
    const sigData = signDigest(key.secretKey, digest, context);
    expect(sigData.length).toBe(EXPECTED[set].sigData);
    expect(sigData.subarray(0, EXPECTED[set].publicKey)).toEqual(key.publicKey);
    const signature = sigData.subarray(EXPECTED[set].publicKey);
    expect(NOBLE[set].verify(signature, digest, key.publicKey, { context })).toBe(true);
    expect(NOBLE[set].verify(signature, digest, key.publicKey, { context: MLDSA_CONTEXT })).toBe(false);
    expect(verifySigData(keyData(key.publicKey, set), digest, sigData)).toBe(false);
  });

  it('round-trips through verifySigData, and fails it after a one-byte change', () => {
    const kd = keyData(key.publicKey, set);
    const sigData = signDigest(key.secretKey, digest);
    expect(verifySigData(kd, digest, sigData)).toBe(true);
    const bad = Uint8Array.from(sigData);
    bad[bad.length - 100]! ^= 1;
    expect(verifySigData(kd, digest, bad)).toBe(false);
    const otherDigest = Uint8Array.from(digest);
    otherDigest[0]! ^= 1;
    expect(verifySigData(kd, otherDigest, sigData)).toBe(false);
  });

  it('exports as the 32-byte seed and imports to the same key', () => {
    const exported = exportMlDsaKey(key);
    expect(exported.seed.length).toBe(32);
    const back = importMlDsaKey(exported);
    expect(back.publicKey).toEqual(key.publicKey);
    expect(back.secretKey).toEqual(key.secretKey);
  });

  it('recognises the parameter set from key lengths', () => {
    expect(parameterSetOfSecretKey(key.secretKey)).toBe(set);
    expect(parameterSetOfPublicKey(key.publicKey)).toBe(set);
  });
});

describe('input checks', () => {
  const key = generateMlDsaKey(65);
  it('signs only 32-byte digests', () => {
    expect(() => signDigest(key.secretKey, new Uint8Array(31))).toThrow();
    expect(() => signDigest(key.secretKey, new Uint8Array(33))).toThrow();
  });
  it('refuses an empty context string', () => {
    expect(() => signDigest(key.secretKey, digest, new Uint8Array(0))).toThrow('context string must not be empty');
  });
  it('rejects secret keys of unknown length', () => {
    expect(() => signDigest(new Uint8Array(100), digest)).toThrow();
  });
  it('generates different keys without a seed', () => {
    expect(generateMlDsaKey(44).publicKey).not.toEqual(generateMlDsaKey(44).publicKey);
  });
});
