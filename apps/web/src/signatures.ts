/**
 * The real signatures this session has produced, for the signature figure.
 * Everything here comes from what the engine reported: the signature data
 * each smart-account signer returned, and the transaction that carried it.
 */
import { STEP_IDS, type LedgerState, type StepId } from './ledger';
import { SIZES } from './sizes';
import type { AuthSignature } from './types';

export type SigStatus = 'submitted' | 'confirmed';

export interface SeenSignature {
  /** The signature bytes alone (for ML-DSA, without the public key in front). */
  readonly signature: Uint8Array;
  /** ML-DSA only: the public key sent in front of the signature. */
  readonly publicKey?: Uint8Array;
  /** The session key that signed, e.g. "ML-DSA key A". */
  readonly signer: string;
  readonly txHash: string;
  readonly txLabel: string;
  readonly step: StepId;
  readonly status: SigStatus;
}

export interface LatestSignatures {
  readonly ed25519?: SeenSignature;
  readonly mlDsa?: SeenSignature;
}

const ML_DSA_DATA = SIZES.mlDsa65PublicKey + SIZES.mlDsa65Signature;

/** Splits one signer's signature data by its size; undefined for any other size. */
export function classify(sig: AuthSignature): { kind: 'ed25519' | 'mlDsa'; signature: Uint8Array; publicKey?: Uint8Array } | undefined {
  if (sig.data.length === SIZES.ed25519Signature) return { kind: 'ed25519', signature: sig.data };
  if (sig.data.length === ML_DSA_DATA) {
    return { kind: 'mlDsa', publicKey: sig.data.slice(0, SIZES.mlDsa65PublicKey), signature: sig.data.slice(SIZES.mlDsa65PublicKey) };
  }
  return undefined;
}

/**
 * The most recent ed25519 and ML-DSA-65 signatures in the ledger, in step
 * order: confirmed transactions first, then the one awaiting confirmation.
 */
export function latestSignatures(ledger: LedgerState): LatestSignatures {
  let ed25519: SeenSignature | undefined;
  let mlDsa: SeenSignature | undefined;
  const see = (step: StepId, hash: string, label: string, sigs: readonly AuthSignature[] | undefined, status: SigStatus) => {
    for (const sig of sigs ?? []) {
      const c = classify(sig);
      if (c === undefined) continue;
      const seen: SeenSignature = {
        signature: c.signature,
        ...(c.publicKey === undefined ? {} : { publicKey: c.publicKey }),
        signer: sig.label,
        txHash: hash,
        txLabel: label,
        step,
        status,
      };
      if (c.kind === 'ed25519') ed25519 = seen;
      else mlDsa = seen;
    }
  };
  for (const step of STEP_IDS) {
    const s = ledger.steps[step];
    const txs = s.result?.txs ?? s.live?.confirmed ?? [];
    for (const tx of txs) see(step, tx.hash, tx.label, tx.signatures, 'confirmed');
    const pending = s.status === 'running' ? s.live?.pending : undefined;
    if (pending !== undefined) see(step, pending.hash, pending.label, pending.signatures, 'submitted');
  }
  return { ...(ed25519 === undefined ? {} : { ed25519 }), ...(mlDsa === undefined ? {} : { mlDsa }) };
}
