/**
 * Submitting Soroban transactions whose authorization entries a smart
 * account signs.
 *
 * Simulation in recording mode does not run the account's `__check_auth`, so
 * the resources it reports leave out signature verification. ML-DSA
 * verification is expensive, and a transaction assembled from that first
 * simulation would run out of budget. The flow is therefore:
 *
 * 1. simulate in recording mode to learn the authorization entries;
 * 2. sign each smart-account entry with its signers;
 * 3. simulate again in enforcing mode with the signed entries, which runs
 *    `__check_auth` and measures the real resources (and rejects bad
 *    signatures before anything is sent);
 * 4. assemble, sign the envelope, send and poll for the result.
 */
import {
  Account,
  Address,
  BASE_FEE,
  authorizeEntry,
  Keypair,
  Operation,
  TransactionBuilder,
  rpc,
  xdr,
  type Transaction,
} from '@stellar/stellar-sdk';
import { authDigest, authPayload, type SignerSignature } from './account.js';
import { errorsInEvents } from './diagnostics.js';
import { withRpcRetry, type RetryOptions } from './retry.js';
import type { AccountSigner } from './signers.js';

export interface Network {
  readonly server: rpc.Server;
  readonly networkPassphrase: string;
  /**
   * Overrides for the retry of RPC calls on transport errors (see
   * {@link isTransientError}); for example `{ sleep }` in tests.
   */
  readonly retry?: Partial<RetryOptions>;
}

/** The RPC answered, and the account does not exist. */
export class AccountNotFoundError extends Error {
  constructor(readonly address: string) {
    super(`Account not found: ${address}`);
    this.name = 'AccountNotFoundError';
  }
}

/**
 * Loads a classic account for its sequence number. Unlike the SDK's
 * `getAccount`, which reports every failure as "Account not found", this
 * throws {@link AccountNotFoundError} only when the RPC answered without the
 * account. Transport errors are retried and then rethrown as they are.
 */
export async function loadAccount(network: Network, address: string): Promise<Account> {
  const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrPublicKey() }));
  const res = await call(network, () => network.server.getLedgerEntries(key));
  const entry = res.entries[0]?.val;
  if (entry === undefined || entry.type !== 'account') throw new AccountNotFoundError(address);
  return new Account(address, entry.value.seqNum.toString());
}

/** Runs one RPC call, retrying transport errors only. */
function call<T>(network: Network, fn: () => Promise<T>): Promise<T> {
  return withRpcRetry(fn, network.retry);
}

/** How one smart account signs the authorization entries that name it. */
export interface AccountAuthorization {
  /** The smart account's contract address (C...). */
  readonly account: string;
  /**
   * Context rule ids, one per auth context (each node of the entry's
   * invocation tree, root first). A single number selects the same rule for
   * every context.
   */
  readonly contextRuleIds: number | readonly number[];
  /** The signers to include; a rule without policies needs all of its signers. */
  readonly signers: readonly AccountSigner[];
}

export interface InvokeOptions {
  readonly network: Network;
  /** Pays the fee and signs the transaction envelope. */
  readonly source: Keypair;
  /** A single `invokeHostFunction` operation, without authorization entries. */
  readonly operation: xdr.Operation;
  readonly authorizations?: readonly AccountAuthorization[];
  /** How many ledgers the signed authorization entries stay valid. Default 100. */
  readonly validForLedgers?: number;
}

/**
 * Thrown when a simulation fails. `detail` is the RPC's error text; `errors`
 * lists the host errors found in the diagnostic events, such as the
 * contract error an account's `__check_auth` raised.
 */
export class SimulationError extends Error {
  constructor(
    readonly stage: 'record' | 'enforce',
    readonly detail: string,
    readonly errors: readonly string[] = [],
  ) {
    super(`${stage}-mode simulation failed: ${firstLine(detail)}${errors.length > 0 ? ` [${errors.join(', ')}]` : ''}`);
    this.name = 'SimulationError';
  }

  /** True if the RPC's error text or any diagnostic event names `error`, e.g. `Error(Contract, #3002)`. */
  includes(error: string): boolean {
    return this.detail.includes(error) || this.errors.includes(error);
  }
}

/** Thrown when a sent transaction does not succeed. */
export class TransactionError extends Error {
  constructor(
    message: string,
    readonly hash: string,
    /** The transaction result code, e.g. `txBadAuth` or `txFailed`, when there is one. */
    readonly resultCode?: string,
  ) {
    super(message);
    this.name = 'TransactionError';
  }
}

export interface PreparedTransaction {
  /** Assembled with the enforcing simulation's resources; not yet signed by the source. */
  readonly transaction: Transaction;
  /** Resources declared from the enforcing simulation. */
  readonly resources: DeclaredResources;
  /** Return value from simulation, when the call returns one. */
  readonly simulatedReturnValue: xdr.ScVal | undefined;
}

export interface DeclaredResources {
  readonly instructions: number;
  readonly diskReadBytes: number;
  readonly writeBytes: number;
  /** The resource fee the transaction declares (an upper bound on what is charged for resources). */
  readonly resourceFee: bigint;
}

export interface TransactionOutcome {
  readonly hash: string;
  readonly ledger: number;
  /** Total fee charged, in stroops (from the transaction result). */
  readonly feeCharged: bigint;
  /** Rent charged inside `feeCharged`, in stroops, when the metadata reports it. */
  readonly rentFeeCharged: bigint | undefined;
  /**
   * Declared resources, from the enforcing simulation. Instructions are the
   * declared budget, not a measurement. Undefined for a transaction without
   * Soroban operations.
   */
  readonly resources: DeclaredResources | undefined;
  /** Size of the signed envelope in bytes. */
  readonly envelopeBytes: number;
  readonly returnValue: xdr.ScVal | undefined;
}

/** Simulates, signs authorization entries and re-simulates. Throws {@link SimulationError} on failure. */
export async function prepareInvocation(opts: InvokeOptions): Promise<PreparedTransaction> {
  const { network, source } = opts;
  const { sequence: startSequence } = await loadAccount(network, source.publicKey()).then((a) => ({
    sequence: a.sequenceNumber(),
  }));
  // Both builds below use the same sequence number.
  const build = (op: xdr.Operation) =>
    new TransactionBuilder(new Account(source.publicKey(), startSequence), { fee: BASE_FEE, networkPassphrase: network.networkPassphrase })
      .addOperation(op)
      .setTimeout(300)
      .build();

  const unsigned = build(opts.operation);
  const recorded = await call(network, () => network.server.simulateTransaction(unsigned));
  if (!rpc.Api.isSimulationSuccess(recorded)) {
    throw simulationError('record', recorded);
  }

  const entries = recorded.result?.auth ?? [];
  const needsSigning = entries.some((e) => e.credentials.type !== 'sorobanCredentialsSourceAccount');
  if (!needsSigning) {
    return assemble(unsigned, recorded);
  }

  const { sequence } = await call(network, () => network.server.getLatestLedger());
  const validUntil = sequence + (opts.validForLedgers ?? 100);
  const signed: xdr.SorobanAuthorizationEntry[] = [];
  for (const entry of entries) {
    signed.push(await signEntry(entry, opts.authorizations ?? [], validUntil, network.networkPassphrase));
  }

  const func = hostFunctionOf(unsigned);
  const withAuth = build(Operation.invokeHostFunction({ func, auth: signed }));
  const enforced = await call(network, () => network.server.simulateTransaction(withAuth, undefined, 'enforce'));
  if (!rpc.Api.isSimulationSuccess(enforced)) {
    throw simulationError('enforce', enforced);
  }
  return assemble(withAuth, enforced);
}

/** Signs the envelope with `source`, sends it and waits for the result. */
export async function sendPrepared(
  network: Network,
  prepared: PreparedTransaction,
  source: Keypair,
): Promise<TransactionOutcome> {
  prepared.transaction.sign(source);
  return submitTransaction(network, prepared.transaction, prepared.resources);
}

/**
 * Sends an already signed transaction, of any kind, and waits for the
 * result. Throws {@link TransactionError} if the RPC rejects it (for example
 * `txBadAuth`) or if it fails.
 */
export async function submitTransaction(
  network: Network,
  tx: Transaction,
  resources?: DeclaredResources,
): Promise<TransactionOutcome> {
  const hashHex = toHexString(tx.hash());

  // Sending the same signed transaction again is safe: it has one hash and
  // one sequence number, so the network applies it at most once.
  let attempts = 0;
  const send = () =>
    call(network, () => {
      attempts++;
      return network.server.sendTransaction(tx);
    });
  let sent = await send();
  for (let i = 0; sent.status === 'TRY_AGAIN_LATER' && i < 5; i++) {
    await sleep(2000);
    sent = await send();
  }
  // If an earlier attempt reached the network but its answer was lost, the
  // repeat is refused (for example with txBadSeq) although the transaction
  // was accepted. Only then, look the transaction up before reporting.
  const landedEarlier =
    sent.status === 'ERROR' &&
    attempts > 1 &&
    (await call(network, () => network.server.getTransaction(hashHex))).status !== rpc.Api.GetTransactionStatus.NOT_FOUND;
  if (!landedEarlier && (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER')) {
    const code = sent.status === 'ERROR' ? sent.errorResult?.result.type : 'TRY_AGAIN_LATER';
    throw new TransactionError(`transaction rejected by the RPC: ${String(code)}`, hashHex, code);
  }

  // Poll until the deadline. A transient RPC error does not end the wait;
  // it is reported only if the deadline passes without an answer.
  const deadline = Date.now() + 90_000;
  let lastError: unknown;
  for (;;) {
    let got: rpc.Api.GetTransactionResponse;
    try {
      got = await network.server.getTransaction(hashHex);
    } catch (e) {
      lastError = e;
      if (Date.now() > deadline) {
        throw new TransactionError(`timed out waiting for the transaction; last RPC error: ${String(e)}`, hashHex);
      }
      await sleep(1000);
      continue;
    }
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return {
        hash: hashHex,
        ledger: got.ledger,
        feeCharged: got.resultXdr.feeCharged,
        rentFeeCharged: rentFeeOf(got.resultMetaXdr),
        resources,
        envelopeBytes: tx.toEnvelope().toXDR().length,
        returnValue: got.returnValue,
      };
    }
    if (got.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new TransactionError(`transaction failed: ${got.resultXdr.result.type}`, hashHex, got.resultXdr.result.type);
    }
    if (Date.now() > deadline) {
      const detail = lastError === undefined ? '' : `; an earlier RPC error: ${String(lastError)}`;
      throw new TransactionError(`timed out waiting for the transaction${detail}`, hashHex);
    }
    await sleep(1000);
  }
}

/** {@link prepareInvocation} followed by {@link sendPrepared}. */
export async function invoke(opts: InvokeOptions): Promise<TransactionOutcome> {
  return sendPrepared(opts.network, await prepareInvocation(opts), opts.source);
}

/** Simulates a read-only contract call and returns its result. */
export async function simulateRead(
  network: Network,
  sourcePublicKey: string,
  contract: string,
  method: string,
  args: xdr.ScVal[],
): Promise<xdr.ScVal> {
  const account = await loadAccount(network, sourcePublicKey);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: network.networkPassphrase })
    .addOperation(Operation.invokeContractFunction({ contract, function: method, args }))
    .setTimeout(300)
    .build();
  const sim = await call(network, () => network.server.simulateTransaction(tx));
  if (!rpc.Api.isSimulationSuccess(sim)) throw simulationError('record', sim);
  if (sim.result === undefined) throw new SimulationError('record', 'the simulation returned no result');
  return sim.result.retval;
}

/** Number of auth contexts `__check_auth` receives for an entry: every node of its invocation tree. */
export function countAuthContexts(invocation: xdr.SorobanAuthorizedInvocation): number {
  return 1 + invocation.subInvocations.reduce((n, sub) => n + countAuthContexts(sub), 0);
}

async function signEntry(
  entry: xdr.SorobanAuthorizationEntry,
  authorizations: readonly AccountAuthorization[],
  validUntil: number,
  networkPassphrase: string,
): Promise<xdr.SorobanAuthorizationEntry> {
  if (entry.credentials.type === 'sorobanCredentialsSourceAccount') return entry;
  // Protocol 30 simulation returns ADDRESS_V2 credentials, whose signature
  // payload also binds the address (CAP-71); `authorizeEntry` builds the right
  // preimage for both kinds. Entries with delegates are not supported here.
  const c = entry.credentials;
  const credentials =
    c.type === 'sorobanCredentialsAddress' ? c.address : c.type === 'sorobanCredentialsAddressV2' ? c.addressV2 : null;
  if (credentials === null) throw new Error(`unsupported authorization credentials: ${c.type}`);
  const address = Address.fromScAddress(credentials.address).toString();
  const auth = authorizations.find((a) => a.account === address);
  if (auth === undefined) throw new Error(`no signers given for ${address}, which must authorize this call`);

  const contexts = countAuthContexts(entry.rootInvocation);
  const ruleIds =
    typeof auth.contextRuleIds === 'number' ? Array<number>(contexts).fill(auth.contextRuleIds) : [...auth.contextRuleIds];
  if (ruleIds.length !== contexts) {
    throw new Error(`${contexts} auth contexts need ${contexts} context rule ids, got ${ruleIds.length}`);
  }

  return authorizeEntry(
    entry,
    async (_preimage, payload) => {
      const digest = authDigest(address, payload, ruleIds);
      const signatures: SignerSignature[] = [];
      for (const s of auth.signers) signatures.push({ signer: s.signer, sigData: await s.sign(digest) });
      return { signatureScVal: authPayload(ruleIds, signatures), address };
    },
    validUntil,
    networkPassphrase,
  );
}

function assemble(tx: Transaction, sim: rpc.Api.SimulateTransactionSuccessResponse): PreparedTransaction {
  const data = sim.transactionData.build();
  return {
    transaction: rpc.assembleTransaction(tx, sim).build(),
    resources: {
      instructions: data.resources.instructions,
      diskReadBytes: data.resources.diskReadBytes,
      writeBytes: data.resources.writeBytes,
      resourceFee: data.resourceFee,
    },
    simulatedReturnValue: sim.result?.retval,
  };
}

function hostFunctionOf(tx: Transaction): xdr.HostFunction {
  const op = tx.operations[0];
  if (tx.operations.length !== 1 || op?.type !== 'invokeHostFunction') {
    throw new Error('expected a single invokeHostFunction operation');
  }
  return op.func;
}

function rentFeeOf(meta: xdr.TransactionMeta): bigint | undefined {
  if (meta.type !== 'v4' && meta.type !== 'v3') return undefined;
  const ext = meta.value.sorobanMeta?.ext;
  return ext?.type === 'v1' ? ext.v1.rentFeeCharged : undefined;
}

function simulationError(stage: 'record' | 'enforce', sim: rpc.Api.SimulateTransactionResponse): SimulationError {
  if (rpc.Api.isSimulationError(sim)) return new SimulationError(stage, sim.error, errorsInEvents(sim.events));
  if (rpc.Api.isSimulationRestore(sim)) {
    return new SimulationError(stage, 'the simulation requires restoring archived ledger entries first');
  }
  return new SimulationError(stage, 'unknown simulation failure');
}

function firstLine(s: string): string {
  return s.split('\n', 1)[0] ?? s;
}

function toHexString(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
