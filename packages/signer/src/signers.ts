/**
 * Signers that can authorize for a smart account: each pairs the on-chain
 * `Signer` value with a function that signs the account's auth digest.
 */
import { Keypair } from '@stellar/stellar-sdk';
import type { Signer } from './account.js';
import { keyData, signDigest, type MlDsaKeyPair } from './mldsa.js';

export interface AccountSigner {
  /** The signer as the account stores it. */
  readonly signer: Signer;
  /** Signs a 32-byte auth digest and returns the signature data for the verifier. */
  sign(digest: Uint8Array): Uint8Array | Promise<Uint8Array>;
}

/** An ML-DSA key behind the Bellwether verifier deployed at `verifier`. */
export function mlDsaSigner(verifier: string, key: MlDsaKeyPair): AccountSigner {
  return {
    signer: { kind: 'external', verifier, keyData: keyData(key.publicKey, key.set) },
    sign: (digest) => signDigest(key.secretKey, digest),
  };
}

/**
 * Key data for OpenZeppelin's ed25519 verifier
 * (`examples/multisig-smart-account/ed25519-verifier`): the raw 32-byte
 * public key.
 */
export function ed25519KeyData(keypair: Keypair): Uint8Array {
  return Uint8Array.from(keypair.rawPublicKey());
}

/**
 * An ed25519 key behind OpenZeppelin's ed25519 verifier deployed at
 * `verifier`. The verifier checks a plain ed25519 signature over the 32-byte
 * digest; the signature data is the raw 64-byte signature.
 */
export function ed25519Signer(verifier: string, keypair: Keypair): AccountSigner {
  return {
    signer: { kind: 'external', verifier, keyData: ed25519KeyData(keypair) },
    sign: (digest) => {
      if (digest.length !== 32) throw new Error('digest must be 32 bytes');
      return Uint8Array.from(keypair.sign(digest));
    },
  };
}
