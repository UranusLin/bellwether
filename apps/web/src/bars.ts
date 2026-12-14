import type { Bar } from './scale';
import { SIZES } from './sizes';

/** Rows of the to-scale figure, grouped. */
export const STORED: readonly Bar[] = [
  { id: 'ed-key', label: 'ed25519 public key', segments: [{ label: 'public key', bytes: SIZES.ed25519PublicKey }] },
  { id: 'ml-keydata', label: 'ML-DSA-65 key, as stored: tag + SHA-256 of the public key', segments: [{ label: 'key data', bytes: SIZES.mlDsaKeyData }] },
  {
    id: 'ml-key-whole',
    label: 'ML-DSA-65 public key, if it were stored whole: over the account’s 256-byte limit',
    segments: [{ label: 'public key', bytes: SIZES.mlDsa65PublicKey }],
    ghost: true,
  },
];

export const SENT: readonly Bar[] = [
  { id: 'ed-sig', label: 'ed25519 signature', segments: [{ label: 'signature', bytes: SIZES.ed25519Signature }] },
  {
    id: 'ml-sig',
    label: 'ML-DSA-65 public key + signature',
    segments: [
      { label: 'public key', bytes: SIZES.mlDsa65PublicKey },
      { label: 'signature', bytes: SIZES.mlDsa65Signature },
    ],
  },
];
