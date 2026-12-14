/**
 * Encodings of OpenZeppelin `stellar-accounts` v0.8.0 smart-account types,
 * from `packages/accounts/src/smart_account/storage.rs` at tag v0.8.0.
 *
 * A `#[contracttype]` struct is an `ScMap` from field-name symbols to values,
 * keys in host order. A `#[contracttype]` enum variant is an `ScVec` holding
 * the variant-name symbol and then the variant's fields.
 */
import { Address, xdr } from '@stellar/stellar-sdk';
import { sha256 } from '@noble/hashes/sha2.js';
import { sortedScMap } from './scval-order.js';

/** `Signer::External(verifier, key_data)` or `Signer::Delegated(address)`. */
export type Signer =
  | { readonly kind: 'external'; readonly verifier: string; readonly keyData: Uint8Array }
  | { readonly kind: 'delegated'; readonly address: string };

export function signerToScVal(signer: Signer): xdr.ScVal {
  switch (signer.kind) {
    case 'external':
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol('External'),
        Address.fromString(signer.verifier).toScVal(),
        xdr.ScVal.scvBytes(signer.keyData),
      ]);
    case 'delegated':
      return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Delegated'), Address.fromString(signer.address).toScVal()]);
  }
}

/** `Vec<Signer>`, for example the account constructor's first argument. */
export function signersToScVal(signers: readonly Signer[]): xdr.ScVal {
  return xdr.ScVal.scvVec(signers.map(signerToScVal));
}

function struct(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  return sortedScMap(Object.entries(fields).map(([k, val]) => ({ key: xdr.ScVal.scvSymbol(k), val })));
}

function u32Vec(values: readonly number[]): xdr.ScVal {
  return xdr.ScVal.scvVec(
    values.map((v) => {
      if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new Error(`not a u32: ${v}`);
      return xdr.ScVal.scvU32(v);
    }),
  );
}

/**
 * `AuthDigestPreimage { account, signature_payload, context_rule_ids }`, the
 * value every signer commits to.
 */
export function authDigestPreimage(
  account: string,
  signaturePayload: Uint8Array,
  contextRuleIds: readonly number[],
): xdr.ScVal {
  if (signaturePayload.length !== 32) throw new Error('signature payload must be 32 bytes');
  return struct({
    account: Address.fromString(account).toScVal(),
    signature_payload: xdr.ScVal.scvBytes(signaturePayload),
    context_rule_ids: u32Vec(contextRuleIds),
  });
}

/**
 * The digest `Signer::External` signers sign: `sha256(xdr(preimage))`, as
 * `AuthDigestPreimage::digest` computes it on chain.
 *
 * `signaturePayload` is the 32-byte payload the host passes to
 * `__check_auth`: the hash of the authorization entry's `HashIdPreimage`.
 */
export function authDigest(account: string, signaturePayload: Uint8Array, contextRuleIds: readonly number[]): Uint8Array {
  return sha256(authDigestPreimage(account, signaturePayload, contextRuleIds).toXDR());
}

/** One signer's entry in the account's signature argument. */
export interface SignerSignature {
  readonly signer: Signer;
  /** Signature data for an external signer. Empty for a delegated signer. */
  readonly sigData: Uint8Array;
}

/**
 * The `AuthPayload { signers: Map<Signer, Bytes>, context_rule_ids: Vec<u32> }`
 * passed to the account's `__check_auth`. The signer map is built in host
 * order, so any mix of signer kinds is accepted.
 *
 * A delegated signer also needs its own nested authorization entry, which
 * this function does not build.
 */
export function authPayload(contextRuleIds: readonly number[], signatures: readonly SignerSignature[]): xdr.ScVal {
  return struct({
    context_rule_ids: u32Vec(contextRuleIds),
    signers: sortedScMap(
      signatures.map((s) => ({ key: signerToScVal(s.signer), val: xdr.ScVal.scvBytes(s.sigData) })),
    ),
  });
}

/** `ContextRuleType::Default`. */
export function defaultContextType(): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Default')]);
}

/** `ContextRuleType::CallContract(address)`. */
export function callContractContextType(contract: string): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('CallContract'), Address.fromString(contract).toScVal()]);
}

/**
 * Arguments for the account's
 * `add_context_rule(context_type, name, valid_until, signers, policies)`.
 * Policies are not supported yet: the rule gets an empty policy map, which
 * means every signer in it must sign.
 */
export function addContextRuleArgs(opts: {
  contextType: xdr.ScVal;
  name: string;
  validUntil?: number;
  signers: readonly Signer[];
}): xdr.ScVal[] {
  if (new TextEncoder().encode(opts.name).length > 20) {
    throw new Error('context rule names are limited to 20 bytes (MAX_NAME_SIZE)');
  }
  return [
    opts.contextType,
    xdr.ScVal.scvString(opts.name),
    opts.validUntil === undefined ? xdr.ScVal.scvVoid() : xdr.ScVal.scvU32(opts.validUntil),
    signersToScVal(opts.signers),
    xdr.ScVal.scvMap([]),
  ];
}

/**
 * `SmartAccountError` codes of OpenZeppelin stellar-accounts v0.8.0
 * (`packages/accounts/src/smart_account/mod.rs`), by contract error number.
 */
export const SMART_ACCOUNT_ERRORS: Readonly<Record<number, string>> = {
  3000: 'ContextRuleNotFound',
  3002: 'UnvalidatedContext',
  3003: 'ExternalVerificationFailed',
  3004: 'NoSignersAndPolicies',
  3005: 'PastValidUntil',
  3006: 'SignerNotFound',
  3007: 'DuplicateSigner',
  3008: 'PolicyNotFound',
  3009: 'DuplicatePolicy',
  3010: 'TooManySigners',
  3011: 'TooManyPolicies',
  3012: 'MathOverflow',
  3013: 'KeyDataTooLarge',
  3014: 'ContextRuleIdsLengthMismatch',
  3015: 'NameTooLong',
  3016: 'UnauthorizedSigner',
  3017: 'DelegatedSignerIsContextContract',
  3018: 'SelfDelegatedSigner',
};

/**
 * Names a host error string such as `Error(Contract, #3002)` as a smart-account
 * error (`UnvalidatedContext`), or returns undefined if it is not one.
 */
export function smartAccountErrorName(hostError: string): string | undefined {
  const m = /^Error\(Contract, #(\d+)\)$/.exec(hostError);
  return m ? SMART_ACCOUNT_ERRORS[Number(m[1])] : undefined;
}
