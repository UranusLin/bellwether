/**
 * Step 8: the same signer package, through a verifier that is not ours. A
 * new OpenZeppelin smart account (account M) registers ML-DSA keys with the
 * ML-DSA verifier that Manatee Wallet deployed on testnet, and pays with them.
 *
 * Written only against the formats Manatee publishes: `spec/formats.md` in
 * https://github.com/lightsail-network/manatee-wallet at commit 12c0f889,
 * sections 5 (key data), 6 (signatures) and 12 (addresses and Wasm hashes).
 */
import { Keypair, hash } from '@stellar/stellar-sdk';
import {
  PARAMETER_SETS,
  concatBytes,
  ed25519Signer,
  generateMlDsaKey,
  mlDsaSigner,
  signDigest,
  type AccountSigner,
  type MlDsaKeyPair,
  type ParameterSet,
  type TransactionOutcome,
} from '@bellwether/signer';
import { FUNDING_STROOPS, PAYMENT_STROOPS } from './config.js';
import { Lane, check, transfer, units } from './lane.js';
import type { Section } from './log.js';
import { ML_DSA_INVALID, addRule, corrupting, createAccount } from './story-a.js';
import { contractWasmHash } from './upstream.js';

/** Section 12: the ML-DSA verifier on testnet, and its Wasm hash. */
export const MANATEE_VERIFIER = 'CANJ3PIMAOBUEIJRQN7FZ2MHUISKQH7PDXHU4L5HLRMK6HSUSFTB6J43';
export const MANATEE_VERIFIER_WASM_HASH = '041be009d865a6e1358c3b59d48e50348e6684d514b9e60aef4a544101c5249b';
/** Section 6: the ML-DSA context string. */
export const MANATEE_CONTEXT: Uint8Array = new TextEncoder().encode('manatee-wallet/v1');

/** Section 5: the layout version, and the role that has no extra fields ("hardening"). */
const LAYOUT_VERSION = 0x01;
const ROLE_HARDENING = 0x02;

/**
 * Manatee's key data for a raw ML-DSA key:
 * `sha256(publicKey) ‖ 0x01 ‖ param ‖ role`. Its `param` byte (0x2C, 0x41 or
 * 0x57) is the parameter set's number. Their verifier reads only the hash.
 */
export function manateeKeyData(key: Pick<MlDsaKeyPair, 'publicKey' | 'set'>): Uint8Array {
  return concatBytes(hash(key.publicKey), Uint8Array.of(LAYOUT_VERSION, key.set, ROLE_HARDENING));
}

/** An ML-DSA key behind Manatee Wallet's verifier. */
export function manateeSigner(key: MlDsaKeyPair): AccountSigner {
  return {
    signer: { kind: 'external', verifier: MANATEE_VERIFIER, keyData: manateeKeyData(key) },
    sign: (digest) => signDigest(key.secretKey, digest, MANATEE_CONTEXT),
  };
}

/** Why step 8 cannot run, given the Wasm hash found at the verifier's address; undefined if it can. */
export function manateeSkipReason(found: string | undefined): string | undefined {
  if (found === MANATEE_VERIFIER_WASM_HASH) return undefined;
  return found === undefined
    ? `there is no contract at ${MANATEE_VERIFIER} (testnet may have been reset)`
    : `the contract at ${MANATEE_VERIFIER} has Wasm hash ${found}, not the published ${MANATEE_VERIFIER_WASM_HASH}`;
}

export interface StoryM {
  readonly account: string;
  /** First use, then steady state, per parameter set. */
  readonly payments: Readonly<Record<ParameterSet, readonly TransactionOutcome[]>>;
}

/** Runs step 8, or prints why it was skipped and returns undefined. */
export async function storyM(lane: Lane, section: Section, ctx: { sac: string }): Promise<StoryM | undefined> {
  lane.out = section;
  const { sac } = ctx;
  const skip = manateeSkipReason(await contractWasmHash(lane.network.server, MANATEE_VERIFIER));
  if (skip !== undefined) {
    lane.print(`  skipped: ${skip}`);
    section.finish();
    return undefined;
  }
  lane.print(`  verifier ${MANATEE_VERIFIER}, deployed by Manatee Wallet; its Wasm hash is the published ${MANATEE_VERIFIER_WASM_HASH.slice(0, 8)}…`);

  const classical = ed25519Signer(lane.upstream.edVerifier, Keypair.random());
  // M pays its own fee payer, as B and C do.
  const pay = (account: string) => transfer(sac, account, lane.payer.publicKey(), PAYMENT_STROOPS);
  const account = await createAccount(lane, 'M', [classical], sac, 2n * FUNDING_STROOPS);

  const payments = {} as Record<ParameterSet, readonly TransactionOutcome[]>;
  for (const set of PARAMETER_SETS) {
    const key = generateMlDsaKey(set);
    const signer = manateeSigner(key);
    const rule = await addRule(lane, `Add a rule = [ML-DSA-${set} on Manatee Wallet's verifier] to M, signed by the ed25519 key`, account, `manatee-ml-dsa-${set}`, [signer], {
      rule: 0,
      signers: [classical],
    });
    const by = (s: AccountSigner) => [{ account, contextRuleIds: rule, signers: [s] }];
    if (set === 65) {
      await lane.refuse("a corrupted ML-DSA signature, on Manatee Wallet's verifier", ML_DSA_INVALID, pay(account), by(corrupting(signer)));
      const ownContext: AccountSigner = { signer: signer.signer, sign: mlDsaSigner(MANATEE_VERIFIER, key).sign };
      await lane.refuse("a signature under Bellwether's own context string, on Manatee Wallet's verifier", ML_DSA_INVALID, pay(account), by(ownContext));
    }
    const label = `Pay ${units(PAYMENT_STROOPS)} XLM from M, ML-DSA-${set} key alone, Manatee Wallet's verifier`;
    payments[set] = [
      await lane.send(`${label} (first use)`, pay(account), by(signer)),
      await lane.send(`${label} (steady state)`, pay(account), by(signer)),
    ];
  }
  const left = await lane.balance(sac, account);
  const expected = 2n * FUNDING_STROOPS - 6n * PAYMENT_STROOPS;
  check(left === expected, `account M should hold ${units(expected)} XLM, holds ${units(left)}`);
  lane.print(`  check account M ${units(2n * FUNDING_STROOPS)} → ${units(left)} XLM after six payments`);
  section.finish();
  return { account, payments };
}
