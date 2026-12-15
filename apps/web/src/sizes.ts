/**
 * Byte sizes shown on the page before the signer code is loaded. A unit
 * test checks them against @bellwether/signer and the account's limits.
 */
export const SIZES = {
  ed25519PublicKey: 32,
  ed25519Signature: 64,
  mlDsa65PublicKey: 1952,
  mlDsa65Signature: 3309,
  /** `tag ‖ sha256(public key)`, what the account stores for an ML-DSA key. */
  mlDsaKeyData: 33,
  /** OpenZeppelin v0.8.0 caps a signer's key data at 256 bytes. */
  accountKeyDataCap: 256,
} as const;

export const ML_DSA_65_SIG_DATA = SIZES.mlDsa65PublicKey + SIZES.mlDsa65Signature;

/** The most signature data one authorization in this demo carries: hybrid mode, both keys. */
export const SIG_SCALE = SIZES.ed25519Signature + ML_DSA_65_SIG_DATA;
