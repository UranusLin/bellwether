/** The words on each ledger line. */
import type { StepId } from './ledger';

export interface StepCopy {
  readonly title: string;
  /** What is about to happen, in plain words. */
  readonly about: string;
  /** What the chain verified, shown once the step is done. */
  readonly verified: string;
}

export const STEP_COPY: Readonly<Record<StepId, StepCopy>> = {
  setup: {
    title: 'Prepare the bench',
    about:
      'Make a throwaway fee payer and fund it from Friendbot, check that OpenZeppelin’s account code and ed25519 verifier are on testnet, then put this repository’s ML-DSA verifier on chain: upload its code if testnet lacks it, and deploy a fresh instance for this session.',
    verified:
      'The network deployed the new instance from code stored under the SHA-256 this page checked when it was built, so the instance runs exactly that binary.',
  },
  create: {
    title: 'Create a standard smart account',
    about:
      'Deploy account A from OpenZeppelin’s unmodified smart-account code. Its only rule, rule 0, holds one classical ed25519 key. Then move 5 test XLM into it.',
    verified: 'The account’s constructor stored rule 0 with the ed25519 key as its only signer.',
  },
  add: {
    title: 'Add a quantum-safe key',
    about:
      'Add rule 1 to the live account, holding an ML-DSA-65 key. One transaction, authorized by the classical key under rule 0. No funds move to a new account.',
    verified:
      'OpenZeppelin’s ed25519 verifier checked a 64-byte signature over the account’s auth digest, and rule 0 allowed the change.',
  },
  pay: {
    title: 'Pay with the ML-DSA key alone',
    about: 'Send 1 XLM out of account A, authorized only by the ML-DSA-65 key under rule 1.',
    verified:
      'The Bellwether verifier hashed the 1,952-byte public key that came with the signature, matched it to the 33 bytes stored in rule 1, and the network’s own ML-DSA-65 check accepted the 3,309-byte signature.',
  },
  refuse: {
    title: 'Try what must be refused',
    about:
      'Sign two payments that must fail: one with a single byte of the ML-DSA signature changed, and one with the ML-DSA key under the classical rule 0. Each is checked by the testnet RPC with the account’s checks enforced; nothing is sent.',
    verified:
      'The ML-DSA check rejected the altered signature, and the account rejected a key that is not part of the rule it was asked to use.',
  },
  retire: {
    title: 'Retire the classical key',
    about:
      'Remove rule 0, authorized by the ML-DSA key. Then show the classical key is refused under either rule, and that the ML-DSA key still pays.',
    verified: 'Rule 0 is gone. Only rule 1, the ML-DSA-65 key, can authorize for account A.',
  },
  hybrid: {
    title: 'Hybrid mode, on a second account',
    about:
      'Create account B with its own classical key, add a rule that needs both an ed25519 and an ML-DSA-65 key, and remove B’s classical-only rule. Then try each key alone, and both together.',
    verified:
      'A rule without policies is satisfied only when every signer in it signs, so either key alone was refused and both together paid.',
  },
};
