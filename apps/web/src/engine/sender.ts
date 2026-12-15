/**
 * Sends the session's transactions so that running a step again never
 * applies an action twice.
 *
 * Each send has a key (the step and the action's label). An action that
 * already succeeded returns its earlier result. For one whose transaction
 * was signed and submitted but not confirmed, the earlier transaction is
 * looked up first (resume.ts decides): if it landed, its result is reused;
 * while it can still land, the same signed transaction is submitted again,
 * which the network applies at most once; only once it has failed or
 * expired is a new transaction built.
 */
import type { Keypair, Transaction, xdr } from '@stellar/stellar-sdk';
import { rpc } from '@stellar/stellar-sdk';
import {
  prepareInvocation,
  submitTransaction,
  toHex,
  withRpcRetry,
  type AccountAuthorization,
  type AccountSigner,
  type DeclaredResources,
  type Network,
} from '@bellwether/signer';
import type { AuthSignature, Phase, TxRecord } from '../types';
import { decideResume } from './resume';

export type Report = (phase: Phase) => void;

/** A signer with the name the page shows for it. */
export interface Named {
  readonly label: string;
  readonly signer: AccountSigner;
}

export interface Authorization {
  readonly account: string;
  readonly contextRuleIds: number;
  readonly signers: readonly Named[];
}

/** What callers use from a confirmed transaction. */
export interface Sent {
  readonly hash: string;
  readonly returnValue: xdr.ScVal | undefined;
}

/** A transaction signed and submitted but not yet confirmed. */
interface Pending {
  readonly tx: Transaction;
  readonly hash: string;
  readonly resources: DeclaredResources;
  /** The transaction's upper time bound, in seconds since the epoch. */
  readonly maxTime: number;
  readonly sigBytes: number | null;
  readonly signedBy: string;
  readonly signatures: readonly AuthSignature[];
}

export interface SenderOptions {
  /** Milliseconds since the epoch; replaceable for tests. */
  readonly now?: () => number;
}

export class Sender {
  private readonly pending = new Map<string, Pending>();
  private readonly completed = new Map<string, { readonly record: TxRecord; readonly sent: Sent }>();
  private readonly now: () => number;

  constructor(
    private readonly network: Network,
    private readonly payer: Keypair,
    opts: SenderOptions = {},
  ) {
    this.now = opts.now ?? (() => Date.now());
  }

  /** Whether an action with this key has a submitted, unconfirmed transaction. */
  isPending(key: string): boolean {
    return this.pending.has(key);
  }

  async send(
    key: string,
    label: string,
    operation: xdr.Operation,
    auth: readonly Authorization[],
    report: Report,
    signal: AbortSignal,
    signedBy?: string,
  ): Promise<{ record: TxRecord; sent: Sent }> {
    const done = this.completed.get(key);
    if (done !== undefined) return done;
    const signers = signedBy ?? auth.flatMap((a) => a.signers.map((s) => s.label)).join(' + ');

    const earlier = this.pending.get(key);
    if (earlier !== undefined) {
      const resumed = await this.resume(key, label, earlier, report, signal);
      if (resumed !== undefined) return resumed;
    }

    signal.throwIfAborted();
    let sigBytes: number | null = null;
    const signatures: AuthSignature[] = [];
    const authorizations: AccountAuthorization[] = auth.map((a) => ({
      account: a.account,
      contextRuleIds: a.contextRuleIds,
      signers: a.signers.map((n) => ({
        signer: n.signer.signer,
        sign: async (digest: Uint8Array) => {
          report({ text: `Signing the account’s auth digest with ${n.label}…` });
          const sig = await n.signer.sign(digest);
          sigBytes = (sigBytes ?? 0) + sig.length;
          signatures.push({ label: n.label, data: Uint8Array.from(sig) });
          return sig;
        },
      })),
    }));
    report({ text: `${label}: simulating…` });
    const prepared = await prepareInvocation({ network: this.network, source: this.payer, operation, authorizations });
    // Nothing has been sent yet: stop here if the session was abandoned.
    signal.throwIfAborted();
    const tx = prepared.transaction;
    tx.sign(this.payer);
    const pending: Pending = {
      tx,
      hash: toHex(tx.hash()),
      resources: prepared.resources,
      maxTime: Number(tx.timeBounds?.maxTime ?? 0),
      sigBytes,
      signedBy: signers,
      signatures,
    };
    this.pending.set(key, pending);
    return this.submit(key, label, pending, report);
  }

  private async submit(key: string, label: string, p: Pending, report: Report): Promise<{ record: TxRecord; sent: Sent }> {
    report({ text: `${label}: submitted, waiting for the ledger to close…`, submitted: { hash: p.hash, label, signatures: p.signatures } });
    const outcome = await submitTransaction(this.network, p.tx, p.resources);
    return this.finish(key, report, {
      record: {
        label,
        hash: outcome.hash,
        feeCharged: outcome.feeCharged,
        rentFeeCharged: outcome.rentFeeCharged,
        envelopeBytes: outcome.envelopeBytes,
        sigBytes: p.sigBytes,
        signedBy: p.signedBy,
        signatures: p.signatures,
      },
      sent: { hash: outcome.hash, returnValue: outcome.returnValue },
    });
  }

  private finish(key: string, report: Report, done: { record: TxRecord; sent: Sent }) {
    this.pending.delete(key);
    this.completed.set(key, done);
    report({ text: `${done.record.label}: confirmed.`, confirmed: done.record });
    return done;
  }

  /** Looks up the earlier transaction. Returns its result, or undefined when a new one must be built. */
  private async resume(key: string, label: string, p: Pending, report: Report, signal: AbortSignal) {
    signal.throwIfAborted();
    report({ text: `${label}: checking whether the earlier attempt ${p.hash.slice(0, 8)}… landed…` });
    const got = await withRpcRetry(() => this.network.server.getTransaction(p.hash), this.network.retry);
    const decision = decideResume(got.status, this.now() / 1000, p.maxTime);
    if (decision === 'resend') {
      this.pending.delete(key);
      return undefined;
    }
    if (decision === 'resubmit' || got.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      signal.throwIfAborted();
      return this.submit(key, label, p, report);
    }
    const meta = got.resultMetaXdr;
    const ext = meta.type === 'v4' || meta.type === 'v3' ? meta.value.sorobanMeta?.ext : undefined;
    return this.finish(key, report, {
      record: {
        label,
        hash: p.hash,
        feeCharged: BigInt(got.resultXdr.feeCharged),
        rentFeeCharged: ext?.type === 'v1' ? BigInt(ext.v1.rentFeeCharged) : undefined,
        envelopeBytes: got.envelopeXdr.toXDR().length,
        sigBytes: p.sigBytes,
        signedBy: p.signedBy,
        signatures: p.signatures,
      },
      sent: { hash: p.hash, returnValue: got.returnValue },
    });
  }
}
