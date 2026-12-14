/**
 * The Soroban host's total order on `ScVal`, needed to build an `ScMap` the
 * host accepts: it rejects a map whose keys are not strictly increasing in
 * this order with `Error(Value, InvalidInput)`.
 *
 * This follows `impl Compare<ScVal> for Budget` in
 * `soroban-env-host/src/host/comparison.rs`:
 *
 * - Values of different types compare by their `ScValType` discriminant.
 * - `Vec` compares element by element, then by length (a prefix sorts first).
 *   `Map` does the same over its entries, comparing key, then value.
 * - `Bytes`, `String`, `Symbol` and `ExecutableTag` compare their contents as
 *   unsigned bytes, a prefix sorting first. Note that this is not the order of
 *   their XDR encodings, which start with the length.
 * - `Void` and `LedgerKeyContractInstance` are equal to themselves.
 * - Every other type has a fixed-size value compared with Rust's derived
 *   `Ord`. For unsigned fields and enum discriminants that is the order of the
 *   big-endian XDR bytes. The signed types (`I32`, `I64`, `I128`, `I256` and
 *   `LedgerKeyNonce`, an `i64`) put the sign in the first byte of the value;
 *   flipping that bit makes byte order equal numeric order. `Address` holds
 *   only unsigned fields and discriminants, so its XDR bytes sort correctly
 *   (G-addresses, type 0, before C-addresses, type 1).
 * - `ContractInstance` is never a sensible map key and is not supported.
 */
import { xdr } from '@stellar/stellar-sdk';
import { compareBytes } from './bytes.js';

// ScValType discriminants (Stellar-contract.x).
const T_VOID = 1;
const T_I32 = 4;
const T_I64 = 6;
const T_I128 = 10;
const T_I256 = 12;
const T_BYTES = 13;
const T_STRING = 14;
const T_SYMBOL = 15;
const T_VEC = 16;
const T_MAP = 17;
const T_CONTRACT_INSTANCE = 19;
const T_LEDGER_KEY_CONTRACT_INSTANCE = 20;
const T_LEDGER_KEY_NONCE = 21;
const T_EXECUTABLE_TAG = 22;

const SIGNED = new Set([T_I32, T_I64, T_I128, T_I256, T_LEDGER_KEY_NONCE]);

/** Returns a negative number, zero or a positive number, as `a` sorts before, equal to or after `b`. */
export function compareScVal(a: xdr.ScVal, b: xdr.ScVal): number {
  const xa = a.toXDR();
  const xb = b.toXDR();
  const ta = discriminant(xa);
  const tb = discriminant(xb);
  if (ta !== tb) return ta < tb ? -1 : 1;

  switch (ta) {
    case T_VEC:
      return compareLists(vecOf(a), vecOf(b), compareScVal);
    case T_MAP:
      return compareLists(mapOf(a), mapOf(b), (x, y) => compareScVal(x.key, y.key) || compareScVal(x.val, y.val));
    case T_BYTES:
    case T_STRING:
    case T_SYMBOL:
    case T_EXECUTABLE_TAG:
      return compareBytes(opaqueContents(xa), opaqueContents(xb));
    case T_VOID:
    case T_LEDGER_KEY_CONTRACT_INSTANCE:
      return 0;
    case T_CONTRACT_INSTANCE:
      throw new Error('comparing ScVal contract instances is not supported');
    default: {
      // Fixed-size value. Address variants differ in length (an account
      // address encodes longer than a contract address), but their
      // discriminant comes first, so the first differing byte is found before
      // either value ends.
      const va = xa.slice(4);
      const vb = xb.slice(4);
      if (SIGNED.has(ta)) {
        va[0]! ^= 0x80;
        vb[0]! ^= 0x80;
      }
      return compareBytes(va, vb);
    }
  }
}

/** Returns `entries` sorted by key in host order, as an `ScMap`. Throws on duplicate keys. */
export function sortedScMap(entries: readonly { key: xdr.ScVal; val: xdr.ScVal }[]): xdr.ScVal {
  const sorted = [...entries].sort((x, y) => compareScVal(x.key, y.key));
  for (let i = 1; i < sorted.length; i++) {
    if (compareScVal(sorted[i - 1]!.key, sorted[i]!.key) === 0) {
      throw new Error('duplicate ScMap key');
    }
  }
  return xdr.ScVal.scvMap(sorted.map((e) => new xdr.ScMapEntry({ key: e.key, val: e.val })));
}

function discriminant(encoded: Uint8Array): number {
  return ((encoded[0]! << 24) | (encoded[1]! << 16) | (encoded[2]! << 8) | encoded[3]!) >>> 0;
}

/** Contents of an XDR variable-length opaque or string that follows the 4-byte type. */
function opaqueContents(encoded: Uint8Array): Uint8Array {
  const len = discriminant(encoded.subarray(4, 8));
  return encoded.subarray(8, 8 + len);
}

function vecOf(v: xdr.ScVal): readonly xdr.ScVal[] {
  if (v.type !== 'scvVec' || v.vec === null) throw new Error('ScVal Vec without a value');
  return v.vec;
}

function mapOf(v: xdr.ScVal): readonly xdr.ScMapEntry[] {
  if (v.type !== 'scvMap' || v.map === null) throw new Error('ScVal Map without a value');
  return v.map;
}

function compareLists<T>(a: readonly T[], b: readonly T[], cmp: (x: T, y: T) => number): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = cmp(a[i]!, b[i]!);
    if (d !== 0) return d;
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}
