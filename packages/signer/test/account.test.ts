import { describe, expect, it } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import { Keypair, StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';
import {
  addContextRuleArgs,
  authDigest,
  authDigestPreimage,
  authPayload,
  defaultContextType,
  ed25519Signer,
  fromHex,
  generateMlDsaKey,
  keyData,
  mlDsaSigner,
  signerToScVal,
  toHex,
  verifySigData,
} from '../src/index.js';

// Observed on testnet on 2026-12-15: the account's own `auth_digest`
// function (OpenZeppelin stellar-accounts v0.8.0, Wasm hash c514d35e…),
// simulated on the account CC4MVWB4…7WJKKR with these preimages. The same
// three values come out of `authDigest` locally.
const ACCOUNT = 'CC4MVWB4GU2M7HALDMBSIUEY5NDH6POS7AM7FUKPCMYFISTHLM7WJKKR';
const PAYLOAD = new Uint8Array(32).fill(7);
const VECTORS: [number[], string][] = [
  [[0, 1], '8cff45d7a4af61b202f318a40f8c8c4e02f52ea7d5c0e3241ca2e9a1ab5edba7'],
  [[0], '79317ff51bb076a565fa6182f0a945ce16df069ea1135bba93526e638394ac63'],
  [[2, 0, 1], '687f47f5b52f773c6bc984102af41188e9fdd8b541ad351fb87c252249ecd44b'],
];

const VERIFIER_A = StrKey.encodeContract(new Uint8Array(32).fill(0xaa));
const VERIFIER_B = StrKey.encodeContract(new Uint8Array(32).fill(0x0b));

function mapKeys(v: xdr.ScVal): string[] {
  if (v.type !== 'scvMap' || v.map === null) throw new Error('not a map');
  return v.map.map((e) => String(scValToNative(e.key)));
}

describe('auth digest', () => {
  it.each(VECTORS)('matches the value the account computed on testnet for rule ids %j', (ids, expected) => {
    expect(toHex(authDigest(ACCOUNT, PAYLOAD, ids))).toBe(expected);
  });

  it('encodes AuthDigestPreimage as a map with fields in name order', () => {
    const preimage = authDigestPreimage(ACCOUNT, PAYLOAD, [0, 1]);
    expect(mapKeys(preimage)).toEqual(['account', 'context_rule_ids', 'signature_payload']);
    expect(authDigest(ACCOUNT, PAYLOAD, [0, 1])).toEqual(sha256(preimage.toXDR()));
  });

  it('binds the account, the payload and the rule ids', () => {
    const base = toHex(authDigest(ACCOUNT, PAYLOAD, [0]));
    expect(toHex(authDigest(VERIFIER_A, PAYLOAD, [0]))).not.toBe(base);
    expect(toHex(authDigest(ACCOUNT, new Uint8Array(32).fill(8), [0]))).not.toBe(base);
    expect(toHex(authDigest(ACCOUNT, PAYLOAD, [1]))).not.toBe(base);
  });

  it('rejects a payload that is not 32 bytes', () => {
    expect(() => authDigest(ACCOUNT, new Uint8Array(31), [0])).toThrow();
  });
});

describe('auth payload', () => {
  const ed = Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(3));
  const ml = generateMlDsaKey(65, new Uint8Array(32).fill(4));
  const edSigner = ed25519Signer(VERIFIER_A, ed);
  const mlSigner = mlDsaSigner(VERIFIER_B, ml);

  it('encodes AuthPayload as { context_rule_ids, signers }', () => {
    const payload = authPayload([1], [{ signer: mlSigner.signer, sigData: Uint8Array.of(1) }]);
    expect(mapKeys(payload)).toEqual(['context_rule_ids', 'signers']);
  });

  it('orders a mixed ed25519 + ML-DSA signer map by host order regardless of input order', () => {
    const sigs = [
      { signer: edSigner.signer, sigData: Uint8Array.of(1) },
      { signer: mlSigner.signer, sigData: Uint8Array.of(2) },
    ];
    const a = authPayload([0], sigs).toXDR('base64');
    const b = authPayload([0], [...sigs].reverse()).toXDR('base64');
    expect(a).toBe(b);
    const payload = authPayload([0], sigs);
    if (payload.type !== 'scvMap' || payload.map === null) throw new Error('not a map');
    const signers = payload.map[1]!.val;
    if (signers.type !== 'scvMap' || signers.map === null) throw new Error('not a map');
    // VERIFIER_B (0x0b…) sorts before VERIFIER_A (0xaa…).
    expect(signers.map.map((e) => e.key.toXDR('base64'))).toEqual([
      signerToScVal(mlSigner.signer).toXDR('base64'),
      signerToScVal(edSigner.signer).toXDR('base64'),
    ]);
  });

  it('builds add_context_rule arguments', () => {
    const args = addContextRuleArgs({ contextType: defaultContextType(), name: 'ml-dsa', signers: [mlSigner.signer] });
    expect(args.map((a) => a.type)).toEqual(['scvVec', 'scvString', 'scvVoid', 'scvVec', 'scvMap']);
    expect(() => addContextRuleArgs({ contextType: defaultContextType(), name: 'x'.repeat(21), signers: [] })).toThrow();
  });
});

describe('signers', () => {
  const digest = fromHex(VECTORS[0]![1]);

  it('ed25519: key data is the raw public key and signature data the raw signature', async () => {
    const kp = Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(9));
    const s = ed25519Signer(VERIFIER_A, kp);
    if (s.signer.kind !== 'external') throw new Error('expected an external signer');
    expect(s.signer.keyData).toEqual(Uint8Array.from(kp.rawPublicKey()));
    const sig = await s.sign(digest);
    expect(sig.length).toBe(64);
    expect(kp.verify(digest, sig)).toBe(true);
  });

  it('ML-DSA: key data and signature data verify together', async () => {
    const key = generateMlDsaKey(87);
    const s = mlDsaSigner(VERIFIER_B, key);
    if (s.signer.kind !== 'external') throw new Error('expected an external signer');
    expect(s.signer.keyData).toEqual(keyData(key.publicKey, 87));
    expect(verifySigData(s.signer.keyData, digest, await s.sign(digest))).toBe(true);
  });
});

describe('smart-account error names', () => {
  it('names the codes the walkthrough relies on', async () => {
    const { smartAccountErrorName } = await import('../src/index.js');
    expect(smartAccountErrorName('Error(Contract, #3000)')).toBe('ContextRuleNotFound');
    expect(smartAccountErrorName('Error(Contract, #3002)')).toBe('UnvalidatedContext');
    expect(smartAccountErrorName('Error(Contract, #3016)')).toBe('UnauthorizedSigner');
    expect(smartAccountErrorName('Error(Contract, #1)')).toBeUndefined();
    expect(smartAccountErrorName('Error(Crypto, InvalidInput)')).toBeUndefined();
  });
});
