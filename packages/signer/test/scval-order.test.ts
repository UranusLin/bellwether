import { describe, expect, it } from 'vitest';
import { Keypair, StrKey, scvSortedMap, xdr } from '@stellar/stellar-sdk';
import { compareBytes, compareScVal, signerToScVal, sortedScMap, type Signer } from '../src/index.js';

const G = Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(1)).publicKey();
const C_LOW = StrKey.encodeContract(new Uint8Array(32).fill(0x01));
const C_HIGH = StrKey.encodeContract(new Uint8Array(32).fill(0xf0));

const ext = (verifier: string, keyData: Uint8Array): Signer => ({ kind: 'external', verifier, keyData });
const del = (address: string): Signer => ({ kind: 'delegated', address });

function hexOrder(values: xdr.ScVal[]): xdr.ScVal[] {
  return [...values].sort((a, b) => compareBytes(a.toXDR(), b.toXDR()));
}
function hostOrder(values: xdr.ScVal[]): xdr.ScVal[] {
  return [...values].sort(compareScVal);
}
const enc = (vs: xdr.ScVal[]) => vs.map((v) => v.toXDR('base64'));

describe('compareScVal follows the host order', () => {
  it('orders different types by ScValType', () => {
    expect(compareScVal(xdr.ScVal.scvBool(true), xdr.ScVal.scvVoid())).toBeLessThan(0);
    expect(compareScVal(xdr.ScVal.scvU32(9), xdr.ScVal.scvBytes(new Uint8Array()))).toBeLessThan(0);
    expect(compareScVal(xdr.ScVal.scvSymbol('z'), xdr.ScVal.scvVec([]))).toBeLessThan(0);
  });

  it('orders bytes by content, not by encoded length', () => {
    const short = xdr.ScVal.scvBytes(new Uint8Array(32).fill(0xff));
    const long = xdr.ScVal.scvBytes(new Uint8Array(33).fill(0x00));
    expect(compareScVal(long, short)).toBeLessThan(0);
    // The XDR encodings start with the length, so they sort the other way.
    expect(compareBytes(short.toXDR(), long.toXDR())).toBeLessThan(0);
  });

  it('puts a prefix first', () => {
    expect(compareScVal(xdr.ScVal.scvBytes(Uint8Array.of(1, 2)), xdr.ScVal.scvBytes(Uint8Array.of(1, 2, 0)))).toBeLessThan(0);
    expect(compareScVal(xdr.ScVal.scvSymbol('ab'), xdr.ScVal.scvSymbol('abc'))).toBeLessThan(0);
    expect(compareScVal(xdr.ScVal.scvSymbol('abc'), xdr.ScVal.scvSymbol('b'))).toBeLessThan(0);
    expect(compareScVal(xdr.ScVal.scvVec([xdr.ScVal.scvU32(1)]), xdr.ScVal.scvVec([xdr.ScVal.scvU32(1), xdr.ScVal.scvVoid()]))).toBeLessThan(0);
  });

  it('orders signed integers numerically', () => {
    expect(compareScVal(xdr.ScVal.scvI32(-1), xdr.ScVal.scvI32(1))).toBeLessThan(0);
    expect(compareScVal(xdr.ScVal.scvI64(-5n), xdr.ScVal.scvI64(-4n))).toBeLessThan(0);
    expect(compareScVal(xdr.ScVal.scvU32(0xffffffff), xdr.ScVal.scvU32(1))).toBeGreaterThan(0);
  });

  it('orders account addresses before contract addresses', () => {
    const g = signerToScVal(del(G));
    const c = signerToScVal(del(C_LOW));
    expect(compareScVal(g, c)).toBeLessThan(0);
  });

  it('treats equal values as equal', () => {
    const a = signerToScVal(ext(C_LOW, Uint8Array.of(1, 2, 3)));
    const b = signerToScVal(ext(C_LOW, Uint8Array.of(1, 2, 3)));
    expect(compareScVal(a, b)).toBe(0);
  });
});

describe('signer map ordering', () => {
  const ed25519Key = new Uint8Array(32).fill(0xee);
  const mlDsaKey = Uint8Array.of(65, ...new Uint8Array(32).fill(0x01));
  const signers: Signer[] = [
    ext(C_HIGH, ed25519Key),
    ext(C_LOW, mlDsaKey),
    ext(C_LOW, ed25519Key),
    ext(C_LOW, new Uint8Array(32).fill(0xff)),
    del(C_LOW),
    del(G),
  ];
  const values = signers.map(signerToScVal);

  it('differs from XDR byte order on these signers', () => {
    expect(enc(hostOrder(values))).not.toEqual(enc(hexOrder(values)));
  });

  it('puts Delegated before External, then orders by address, then by key data content', () => {
    const order = hostOrder(values).map((v) => signers[values.indexOf(v)]!);
    expect(order).toEqual([
      del(G),
      del(C_LOW),
      ext(C_LOW, mlDsaKey), // 0x41... before 0xee... although it is one byte longer
      ext(C_LOW, ed25519Key),
      ext(C_LOW, new Uint8Array(32).fill(0xff)),
      ext(C_HIGH, ed25519Key),
    ]);
  });

  it('agrees with the SDK scvSortedMap for every permutation of a mixed set', () => {
    const subset = values.slice(0, 5);
    const entries = subset.map((key, i) => new xdr.ScMapEntry({ key, val: xdr.ScVal.scvU32(i) }));
    const reference = scvSortedMap(entries).toXDR('base64');
    for (const perm of permutations(entries)) {
      expect(sortedScMap(perm).toXDR('base64')).toBe(reference);
    }
  });

  it('rejects duplicate keys', () => {
    const v = signerToScVal(del(G));
    expect(() => sortedScMap([{ key: v, val: xdr.ScVal.scvVoid() }, { key: v, val: xdr.ScVal.scvVoid() }])).toThrow(/duplicate/);
  });
});

function* permutations<T>(items: T[]): Generator<T[]> {
  if (items.length <= 1) {
    yield items;
    return;
  }
  for (let i = 0; i < items.length; i++) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const p of permutations(rest)) yield [items[i]!, ...p];
  }
}
