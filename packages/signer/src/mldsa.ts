/**
 * ML-DSA (FIPS 204) keys in the formats the Bellwether verifier contract
 * (`contracts/verifier`) expects.
 *
 * - key data, stored in the smart account: `tag ‖ sha256(publicKey)`, 33 bytes
 * - signature data, sent with each authorization: `publicKey ‖ signature`
 * - message: the account's 32-byte auth digest, signed with pure ML-DSA (not
 *   HashML-DSA) under the context string {@link MLDSA_CONTEXT}
 */
import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { concatBytes } from './bytes.js';

/**
 * The ML-DSA context string the verifier contract uses. It must equal
 * `CONTEXT` in `contracts/verifier/src/lib.rs`; a unit test reads the Rust
 * source and fails if the two drift apart.
 */
export const MLDSA_CONTEXT: Uint8Array = new TextEncoder().encode('bellwether:oz-smart-account:v1');

/** Parameter sets, named by the tag byte the verifier uses for them. */
export type ParameterSet = 44 | 65 | 87;

export const PARAMETER_SETS: readonly ParameterSet[] = [44, 65, 87];

/** Length of key data: one tag byte and a SHA-256 hash. */
export const KEY_DATA_LENGTH = 33;

/** Length of the digest the account asks the verifier to check. */
export const DIGEST_LENGTH = 32;

const IMPL = { 44: ml_dsa44, 65: ml_dsa65, 87: ml_dsa87 } as const;

export interface ParameterSetSizes {
  readonly publicKey: number;
  readonly secretKey: number;
  readonly signature: number;
  /** `publicKey + signature`: the length of the verifier's signature data. */
  readonly sigData: number;
}

export function sizes(set: ParameterSet): ParameterSetSizes {
  const l = impl(set).lengths;
  const publicKey = l.publicKey!;
  const signature = l.signature!;
  return { publicKey, secretKey: l.secretKey!, signature, sigData: publicKey + signature };
}

/**
 * An ML-DSA key pair. `seed` is the 32-byte FIPS 204 key-generation seed,
 * from which the whole key pair can be rebuilt; it is the export format.
 */
export interface MlDsaKeyPair {
  readonly set: ParameterSet;
  readonly seed: Uint8Array;
  readonly publicKey: Uint8Array;
  readonly secretKey: Uint8Array;
}

/** Generates a key pair, from `seed` if given (32 bytes), or at random. */
export function generateMlDsaKey(set: ParameterSet, seed?: Uint8Array): MlDsaKeyPair {
  const s = seed ?? randomBytes(32);
  if (s.length !== 32) throw new Error('ML-DSA seed must be 32 bytes');
  const { publicKey, secretKey } = impl(set).keygen(s);
  return { set, seed: Uint8Array.from(s), publicKey, secretKey };
}

/** Exported form of a key pair: the parameter set and the 32-byte seed. */
export interface ExportedMlDsaKey {
  readonly set: ParameterSet;
  readonly seed: Uint8Array;
}

export function exportMlDsaKey(key: MlDsaKeyPair): ExportedMlDsaKey {
  return { set: key.set, seed: Uint8Array.from(key.seed) };
}

export function importMlDsaKey(exported: ExportedMlDsaKey): MlDsaKeyPair {
  return generateMlDsaKey(exported.set, exported.seed);
}

/** Returns the parameter set for an encoded secret key, from its length. */
export function parameterSetOfSecretKey(secretKey: Uint8Array): ParameterSet {
  for (const set of PARAMETER_SETS) {
    if (sizes(set).secretKey === secretKey.length) return set;
  }
  throw new Error(`not an ML-DSA secret key: ${secretKey.length} bytes`);
}

/** Returns the parameter set for an encoded public key, from its length. */
export function parameterSetOfPublicKey(publicKey: Uint8Array): ParameterSet {
  for (const set of PARAMETER_SETS) {
    if (sizes(set).publicKey === publicKey.length) return set;
  }
  throw new Error(`not an ML-DSA public key: ${publicKey.length} bytes`);
}

/** Key data for the account's `Signer::External`: `tag ‖ sha256(publicKey)`. */
export function keyData(publicKey: Uint8Array, set: ParameterSet): Uint8Array {
  if (publicKey.length !== sizes(set).publicKey) {
    throw new Error(`ML-DSA-${set} public key must be ${sizes(set).publicKey} bytes`);
  }
  return concatBytes(Uint8Array.of(set), sha256(publicKey));
}

/**
 * Signs a 32-byte digest and returns the verifier's signature data,
 * `publicKey ‖ signature`. The parameter set and public key are derived from
 * the secret key.
 *
 * Signing is hedged (fresh randomness per signature, the FIPS 204 default),
 * so two signatures over the same digest differ.
 *
 * `context` is the ML-DSA context string. Leave it out for the Bellwether
 * verifier; another verifier with the same signature data layout may fix a
 * different one. An empty context is refused: it would leave the signature
 * without domain separation.
 */
export function signDigest(secretKey: Uint8Array, digest: Uint8Array, context: Uint8Array = MLDSA_CONTEXT): Uint8Array {
  if (digest.length !== DIGEST_LENGTH) throw new Error('digest must be 32 bytes');
  if (context.length === 0) throw new Error('the ML-DSA context string must not be empty');
  const dsa = impl(parameterSetOfSecretKey(secretKey));
  const publicKey = dsa.getPublicKey(secretKey);
  const signature = dsa.sign(digest, secretKey, { context });
  return concatBytes(publicKey, signature);
}

/**
 * Checks signature data locally the same way the verifier contract does.
 * Returns false instead of trapping.
 */
export function verifySigData(keyDataBytes: Uint8Array, digest: Uint8Array, sigData: Uint8Array): boolean {
  if (keyDataBytes.length !== KEY_DATA_LENGTH || digest.length !== DIGEST_LENGTH) return false;
  const set = keyDataBytes[0] as number;
  if (set !== 44 && set !== 65 && set !== 87) return false;
  const s = sizes(set);
  if (sigData.length !== s.sigData) return false;
  const publicKey = sigData.subarray(0, s.publicKey);
  const signature = sigData.subarray(s.publicKey);
  const expected = keyData(publicKey, set);
  for (let i = 0; i < KEY_DATA_LENGTH; i++) if (expected[i] !== keyDataBytes[i]) return false;
  return impl(set).verify(signature, digest, publicKey, { context: MLDSA_CONTEXT });
}

function impl(set: ParameterSet) {
  const dsa = IMPL[set];
  if (dsa === undefined) throw new Error(`unknown ML-DSA parameter set ${String(set)}`);
  return dsa;
}
