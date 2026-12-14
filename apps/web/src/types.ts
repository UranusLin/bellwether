/** Values the session engine reports to the page. Plain data, no SDK types. */

export interface TxRecord {
  readonly label: string;
  readonly hash: string;
  /** Total fee charged by the network, in stroops. */
  readonly feeCharged: bigint;
  /** Rent inside `feeCharged`, when the network reports it. */
  readonly rentFeeCharged: bigint | undefined;
  /** Size of the signed transaction envelope. */
  readonly envelopeBytes: number;
  /**
   * Bytes of smart-account signature data in the authorization (all
   * signers), or null when no smart account signed.
   */
  readonly sigBytes: number | null;
  /** Which keys signed, in words. */
  readonly signedBy: string;
}

export interface Refusal {
  readonly label: string;
  /** The error the step requires, e.g. `Error(Contract, #3002)`. */
  readonly expected: string;
  /** Host errors in the failed simulation's diagnostic events. */
  readonly observed: readonly string[];
  /** The smart-account error name for the expected code, when it is one. */
  readonly name: string | undefined;
}

export interface StepResult {
  readonly txs: readonly TxRecord[];
  readonly refusals: readonly Refusal[];
  /** Further facts read back from the chain, one line each. */
  readonly checks: readonly string[];
  readonly elapsedMs: number;
}

export type SignerKind = 'ed25519' | 'ML-DSA-65' | 'unknown';

export interface RuleSigner {
  readonly kind: SignerKind;
  /** Which session key this is, e.g. "classical key A". */
  readonly label: string;
  readonly keyDataBytes: number;
}

export interface Rule {
  readonly id: number;
  readonly name: string;
  readonly signers: readonly RuleSigner[];
}

export interface AccountFacts {
  readonly address: string;
  readonly rules: readonly Rule[];
  readonly balanceStroops?: bigint;
}

export interface SessionFacts {
  readonly feePayer: string;
  readonly verifier?: string;
  readonly verifierWasmHash: string;
  /** Whether this session uploaded the verifier code, or found it already installed. */
  readonly verifierCode?: 'uploaded' | 'already installed';
  readonly accountWasmHash: string;
  readonly ed25519Verifier: string;
  readonly accountA?: AccountFacts;
  readonly accountB?: AccountFacts;
  readonly keys: {
    readonly ed25519PublicKey: number;
    readonly ed25519Signature: number;
    readonly mlDsaPublicKey: number;
    readonly mlDsaSignature: number;
    readonly mlDsaKeyData: number;
  };
}

/** What the engine is doing right now, for the live status line. */
export interface Phase {
  readonly kind: 'fund' | 'check' | 'simulate' | 'sign' | 'submit' | 'read' | 'refuse';
  readonly text: string;
}
