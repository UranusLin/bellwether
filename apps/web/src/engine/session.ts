/**
 * One browser session of the Bellwether story on Stellar testnet. Loaded on
 * demand (it pulls in the Stellar SDK and the ML-DSA code).
 *
 * Every key is generated here and kept in this object only: nothing is
 * stored, logged or rendered except public keys, addresses and sizes. A new
 * page load is a new session.
 *
 * The sequence follows packages/walkthrough (steps 1 to 5 of `pnpm demo`),
 * with one fee payer and every transaction sent one after another.
 */
import {
  Address,
  Asset,
  Keypair,
  Networks,
  Operation,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import {
  KEY_DATA_LENGTH,
  SimulationError,
  addContextRuleArgs,
  defaultContextType,
  ed25519Signer,
  generateMlDsaKey,
  mlDsaSigner,
  AccountNotFoundError,
  isTransientError,
  loadAccount,
  prepareInvocation,
  signersToScVal,
  simulateRead,
  sizes,
  smartAccountErrorName,
  toHex,
  withRetry,
  withRpcRetry,
  type Network,
} from '@bellwether/signer';
import { wasmBase64, wasmSha256 } from 'virtual:verifier-wasm';
import {
  FUNDING_STROOPS,
  OZ_ACCOUNT_WASM_HASH,
  OZ_ED25519_VERIFIER,
  OZ_ED25519_VERIFIER_WASM_HASH,
  PAYMENT_STROOPS,
  RPC_URL,
} from '../config';
import { xlm } from '../format';
import type { StepId } from '../ledger';
import { Sender, type Authorization, type Named, type Report } from './sender';
import type { AccountFacts, Refusal, Rule, RuleSigner, SessionFacts, StepResult, TxRecord } from '../types';

export const NOT_FOUND = 'Error(Contract, #3000)';
export const UNVALIDATED = 'Error(Contract, #3002)';
export const ML_DSA_INVALID = 'Error(Crypto, InvalidInput)';

/** A failure inside a step. `partial` holds what the step had already done on chain. */
export class StepFailure extends Error {
  constructor(
    message: string,
    readonly partial: StepResult,
    /** True when the step stopped because it was aborted. */
    readonly aborted = false,
  ) {
    super(message);
    this.name = 'StepFailure';
  }
}

/** Testnet lacks something this page does not deploy itself (for example after a testnet reset). */
export class PrerequisiteMissing extends Error {
  override name = 'PrerequisiteMissing';
}

/** Friendbot answered HTTP 429 on every attempt. */
export class FriendbotRateLimited extends Error {
  constructor() {
    super('Friendbot is rate-limiting new accounts; wait a minute and try again.');
    this.name = 'FriendbotRateLimited';
  }
}

/** Another step is already running in this session. */
export class SessionBusy extends Error {
  constructor() {
    super('Another step is still running; wait for it to finish.');
    this.name = 'SessionBusy';
  }
}

export interface SessionOptions {
  /** The RPC to use; a stub in tests. */
  readonly network?: Network;
  /** Milliseconds since the epoch; replaceable for tests. */
  readonly now?: () => number;
  /** Waits between Friendbot attempts; replaceable for tests. */
  readonly sleep?: (ms: number) => Promise<void>;
}

interface Recorder {
  readonly txs: TxRecord[];
  readonly refusals: Refusal[];
  readonly checks: string[];
}


export class Session {
  private readonly network: Network;
  private readonly payer = Keypair.random();
  private readonly sac = Asset.native().contractId(Networks.TESTNET);
  private readonly wasm = Uint8Array.from(atob(wasmBase64), (c) => c.charCodeAt(0));

  // Keys of account A and account B. Secret halves never leave this object.
  private readonly classicalA = Keypair.random();
  private readonly mlDsaA = generateMlDsaKey(65);
  private readonly classicalB = Keypair.random();
  private readonly mlDsaB = generateMlDsaKey(65);

  private readonly sender: Sender;
  private readonly sleep: (ms: number) => Promise<void>;
  /** The step now running; with a label it keys each send. */
  private step: StepId = 'setup';
  /** Set while a step runs; aborting it stops the step before its next network call. */
  private signal: AbortSignal = new AbortController().signal;
  private running = false;
  private payBefore: bigint | undefined;
  private verifier: string | undefined;
  private verifierCode: SessionFacts['verifierCode'];
  private accountA: string | undefined;
  private accountB: string | undefined;
  private rulesA: Rule[] | undefined;
  private rulesB: Rule[] | undefined;
  private balanceA: bigint | undefined;
  private fundedPayer = false;
  private fundedA = false;
  private fundedB = false;
  /** Sub-steps of the hybrid step already done, so a retry continues where it stopped. */
  private hybridRuleAdded = false;
  private hybridRule0Removed = false;
  private retireDone = false;

  constructor(opts: SessionOptions = {}) {
    this.network = opts.network ?? { server: new rpc.Server(RPC_URL), networkPassphrase: Networks.TESTNET };
    this.sender = new Sender(this.network, this.payer, opts.now === undefined ? {} : { now: opts.now });
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const computed = toHex(hash(this.wasm));
    if (computed !== wasmSha256) throw new Error(`bundled verifier Wasm hash ${computed} differs from the build-time hash ${wasmSha256}`);
  }

  facts(): SessionFacts {
    const ml = sizes(65);
    const account = (address: string | undefined, rules: Rule[] | undefined, balance?: bigint): AccountFacts | undefined =>
      address === undefined ? undefined : { address, rules: rules ?? [], ...(balance === undefined ? {} : { balanceStroops: balance }) };
    return {
      feePayer: this.payer.publicKey(),
      ...(this.verifier === undefined ? {} : { verifier: this.verifier }),
      ...(this.verifierCode === undefined ? {} : { verifierCode: this.verifierCode }),
      verifierWasmHash: wasmSha256,
      accountWasmHash: OZ_ACCOUNT_WASM_HASH,
      ed25519Verifier: OZ_ED25519_VERIFIER,
      ...(this.accountA === undefined ? {} : { accountA: account(this.accountA, this.rulesA, this.balanceA)! }),
      ...(this.accountB === undefined ? {} : { accountB: account(this.accountB, this.rulesB)! }),
      keys: {
        ed25519PublicKey: this.classicalA.rawPublicKey().length,
        ed25519Signature: 64,
        mlDsaPublicKey: ml.publicKey,
        mlDsaSignature: ml.signature,
        mlDsaKeyData: KEY_DATA_LENGTH,
      },
    };
  }

  /** True while a step is running. */
  get busy(): boolean {
    return this.running;
  }

  /**
   * Runs one step. Only one step runs at a time: a second call while one is
   * running is refused with {@link SessionBusy} and changes nothing. Aborting
   * `signal` stops the step before its next network call; a call already in
   * flight is not recalled.
   */
  async run(step: StepId, report: Report, signal: AbortSignal = new AbortController().signal): Promise<StepResult> {
    if (this.running) throw new SessionBusy();
    this.running = true;
    this.signal = signal;
    const started = performance.now();
    this.step = step;
    const rec: Recorder = { txs: [], refusals: [], checks: [] };
    const result = (): StepResult => ({ txs: [...rec.txs], refusals: [...rec.refusals], checks: [...rec.checks], elapsedMs: performance.now() - started });
    try {
      await this.steps[step](rec, report);
      return result();
    } catch (e) {
      throw new StepFailure(describeError(e), result(), signal.aborted);
    } finally {
      this.running = false;
    }
  }

  private readonly steps: Record<StepId, (rec: Recorder, report: Report) => Promise<void>> = {
    setup: (rec, report) => this.setup(rec, report),
    create: (rec, report) => this.create(rec, report),
    add: (rec, report) => this.add(rec, report),
    pay: (rec, report) => this.pay(rec, report),
    refuse: (rec, report) => this.refuse(rec, report),
    retire: (rec, report) => this.retire(rec, report),
    hybrid: (rec, report) => this.hybrid(rec, report),
  };

  // ------------------------------------------------------------------ steps

  private async setup(rec: Recorder, report: Report): Promise<void> {
    if (!this.fundedPayer) {
      report({ kind: 'fund', text: 'Asking Friendbot to fund the fee payer…' });
      await this.fund(this.payer.publicKey(), report);
      this.fundedPayer = true;
      rec.checks.push('Friendbot funded the fee payer with test XLM.');
    }

    report({ kind: 'check', text: 'Checking OpenZeppelin’s account code on testnet…' });
    if (!(await this.wasmInstalled(OZ_ACCOUNT_WASM_HASH))) {
      throw new PrerequisiteMissing(
        `OpenZeppelin’s smart-account code (Wasm ${OZ_ACCOUNT_WASM_HASH.slice(0, 8)}…) is not on testnet any more, probably because testnet was reset. ` +
          'This page cannot build it in the browser. `pnpm demo` builds it from the pinned upstream source and uploads it; after that, this page works again.',
      );
    }
    rec.checks.push(`OpenZeppelin v0.8.0 account code ${OZ_ACCOUNT_WASM_HASH.slice(0, 8)}… is installed on testnet`);

    report({ kind: 'check', text: 'Checking OpenZeppelin’s ed25519 verifier on testnet…' });
    const edHash = await this.contractWasmHash(OZ_ED25519_VERIFIER);
    if (edHash !== OZ_ED25519_VERIFIER_WASM_HASH) {
      throw new PrerequisiteMissing(
        `OpenZeppelin’s ed25519 verifier ${OZ_ED25519_VERIFIER.slice(0, 8)}… is ${edHash === undefined ? 'not on testnet' : `running different code (${edHash.slice(0, 8)}…)`}, probably because testnet was reset. ` +
          'Run `pnpm demo`, which deploys one from the pinned upstream source.',
      );
    }
    rec.checks.push(`OpenZeppelin’s ed25519 verifier ${OZ_ED25519_VERIFIER.slice(0, 8)}… runs the expected code ${edHash.slice(0, 8)}…`);

    if (this.verifierCode === undefined) {
      report({ kind: 'check', text: 'Looking for the Bellwether verifier code on testnet…' });
      if (await this.wasmInstalled(wasmSha256)) {
        this.verifierCode = 'already installed';
        rec.checks.push(`The verifier code ${wasmSha256.slice(0, 8)}… was already installed on testnet; it is installed by hash, so it is the same bytes.`);
      } else {
        await this.send(rec, report, 'Upload the verifier code', Operation.uploadContractWasm({ wasm: this.wasm }), [], 'fee payer only');
        this.verifierCode = 'uploaded';
      }
    }

    if (this.verifier === undefined) {
      const out = await this.send(
        rec,
        report,
        'Deploy a fresh verifier instance for this session',
        Operation.createCustomContract({ address: Address.fromString(this.payer.publicKey()), wasmHash: hash(this.wasm), salt: randomSalt() }),
        [],
        'fee payer only',
      );
      this.verifier = Address.fromScVal(out.returnValue!).toString();
    }
    rec.checks.push(`Verifier instance ${this.verifier.slice(0, 8)}… runs code ${wasmSha256.slice(0, 8)}…, the build bundled in this page.`);
  }

  private async create(rec: Recorder, report: Report): Promise<void> {
    if (this.accountA === undefined) {
      this.accountA = await this.createAccount(rec, report, 'A', this.classicalSignerA());
    }
    if (!this.fundedA) {
      await this.send(rec, report, `Move ${xlm(FUNDING_STROOPS)} XLM into account A`, this.transfer(this.payer.publicKey(), this.accountA, FUNDING_STROOPS), [], 'fee payer only');
      this.fundedA = true;
    }
    await this.readA(rec, report);
  }

  private async add(rec: Recorder, report: Report): Promise<void> {
    const account = this.need(this.accountA, 'account A');
    if (!(this.rulesA ?? []).some((r) => r.id === 1)) {
      const signers = [this.mlDsaSignerA().signer.signer];
      const out = await this.send(
        rec,
        report,
        'Add rule 1 holding the ML-DSA-65 key, signed by the classical key under rule 0',
        call(account, 'add_context_rule', addContextRuleArgs({ contextType: defaultContextType(), name: 'ml-dsa-65', signers })),
        [{ account, contextRuleIds: 0, signers: [this.classicalSignerA()] }],
      );
      const id = Number((scValToNative(out.returnValue!) as { id: number }).id);
      if (id !== 1) throw new Error(`expected the new rule to get id 1, got ${id}`);
    }
    await this.readA(rec, report);
  }

  private async pay(rec: Recorder, report: Report): Promise<void> {
    const account = this.need(this.accountA, 'account A');
    const before = (this.payBefore ??= await this.balance(account));
    await this.send(rec, report, `Pay ${xlm(PAYMENT_STROOPS)} XLM from account A to the fee payer, ML-DSA key alone`, this.payFrom(account), [
      { account, contextRuleIds: 1, signers: [this.mlDsaSignerA()] },
    ]);
    const after = await this.balance(account);
    this.balanceA = after;
    if (before - after !== PAYMENT_STROOPS) throw new Error(`account A should have paid ${xlm(PAYMENT_STROOPS)} XLM, but its balance went ${xlm(before)} → ${xlm(after)}`);
    rec.checks.push(`Account A’s balance went ${xlm(before)} → ${xlm(after)} XLM.`);
    await this.readA(rec, report);
  }

  private async refuse(rec: Recorder, report: Report): Promise<void> {
    const account = this.need(this.accountA, 'account A');
    await this.expectRefusal(rec, report, 'A payment with one byte of the ML-DSA signature changed', ML_DSA_INVALID, this.payFrom(account), [
      { account, contextRuleIds: 1, signers: [corrupting(this.mlDsaSignerA())] },
    ]);
    await this.expectRefusal(rec, report, 'The ML-DSA key under the classical rule 0', UNVALIDATED, this.payFrom(account), [
      { account, contextRuleIds: 0, signers: [this.mlDsaSignerA()] },
    ]);
  }

  private async retire(rec: Recorder, report: Report): Promise<void> {
    const account = this.need(this.accountA, 'account A');
    const ml = [{ account, contextRuleIds: 1, signers: [this.mlDsaSignerA()] }];
    if (!this.retireDone) {
      await this.send(rec, report, 'Remove rule 0, signed by the ML-DSA key under rule 1', call(account, 'remove_context_rule', [xdr.ScVal.scvU32(0)]), ml);
      this.retireDone = true;
    }
    await this.readA(rec, report);
    if (this.rulesA?.length !== 1 || this.rulesA[0]?.id !== 1) throw new Error('account A should have exactly one rule left, rule 1');
    rec.checks.push('Rotation took two transactions: step 2 added the ML-DSA rule, this one removed the classical rule.');
    await this.expectRefusal(rec, report, 'The classical key under its removed rule 0', NOT_FOUND, this.payFrom(account), [
      { account, contextRuleIds: 0, signers: [this.classicalSignerA()] },
    ]);
    await this.expectRefusal(rec, report, 'The classical key under the ML-DSA rule 1', UNVALIDATED, this.payFrom(account), [
      { account, contextRuleIds: 1, signers: [this.classicalSignerA()] },
    ]);
    await this.send(rec, report, `Pay ${xlm(PAYMENT_STROOPS)} XLM from account A, ML-DSA key alone, after the retirement`, this.payFrom(account), ml);
    this.balanceA = await this.balance(account);
  }

  private async hybrid(rec: Recorder, report: Report): Promise<void> {
    const classical = this.classicalSignerB();
    const quantumSafe = this.mlDsaSignerB();
    if (this.accountB === undefined) {
      this.accountB = await this.createAccount(rec, report, 'B', classical);
    }
    const account = this.accountB;
    if (!this.fundedB) {
      await this.send(rec, report, `Move ${xlm(FUNDING_STROOPS)} XLM into account B`, this.transfer(this.payer.publicKey(), account, FUNDING_STROOPS), [], 'fee payer only');
      this.fundedB = true;
    }
    if (!this.hybridRuleAdded) {
      const out = await this.send(
        rec,
        report,
        'Add rule 1 holding both keys, signed by B’s classical key under rule 0',
        call(account, 'add_context_rule', addContextRuleArgs({ contextType: defaultContextType(), name: 'hybrid', signers: [classical.signer.signer, quantumSafe.signer.signer] })),
        [{ account, contextRuleIds: 0, signers: [classical] }],
      );
      const id = Number((scValToNative(out.returnValue!) as { id: number }).id);
      if (id !== 1) throw new Error(`expected the hybrid rule to get id 1, got ${id}`);
      this.hybridRuleAdded = true;
    }
    const both = [{ account, contextRuleIds: 1, signers: [classical, quantumSafe] }];
    if (!this.hybridRule0Removed) {
      await this.send(rec, report, 'Remove B’s classical-only rule 0, signed by both keys under the hybrid rule', call(account, 'remove_context_rule', [xdr.ScVal.scvU32(0)]), both);
      this.hybridRule0Removed = true;
    }
    await this.readB(rec, report);
    if (this.rulesB?.length !== 1 || this.rulesB[0]?.signers.length !== 2) throw new Error('account B should have exactly one rule left, the hybrid rule');
    rec.checks.push('Account B has one rule left: the hybrid rule, with two signers and no policies.');
    await this.expectRefusal(rec, report, 'The classical key alone under the hybrid rule', UNVALIDATED, this.payFrom(account), [
      { account, contextRuleIds: 1, signers: [classical] },
    ]);
    await this.expectRefusal(rec, report, 'The ML-DSA key alone under the hybrid rule', UNVALIDATED, this.payFrom(account), [
      { account, contextRuleIds: 1, signers: [quantumSafe] },
    ]);
    await this.expectRefusal(rec, report, 'The classical key under B’s removed rule 0', NOT_FOUND, this.payFrom(account), [
      { account, contextRuleIds: 0, signers: [classical] },
    ]);
    await this.send(rec, report, `Pay ${xlm(PAYMENT_STROOPS)} XLM from account B, both keys under the hybrid rule`, this.payFrom(account), both);
  }

  // ---------------------------------------------------------------- helpers

  private classicalSignerA(): Named {
    return { label: 'classical key A', signer: ed25519Signer(OZ_ED25519_VERIFIER, this.classicalA) };
  }
  private mlDsaSignerA(): Named {
    return { label: 'ML-DSA key A', signer: mlDsaSigner(this.need(this.verifier, 'the verifier'), this.mlDsaA) };
  }
  private classicalSignerB(): Named {
    return { label: 'classical key B', signer: ed25519Signer(OZ_ED25519_VERIFIER, this.classicalB) };
  }
  private mlDsaSignerB(): Named {
    return { label: 'ML-DSA key B', signer: mlDsaSigner(this.need(this.verifier, 'the verifier'), this.mlDsaB) };
  }

  private need<T>(value: T | undefined, what: string): T {
    if (value === undefined) throw new Error(`${what} does not exist yet; run the earlier steps first`);
    return value;
  }

  private async createAccount(rec: Recorder, report: Report, label: string, signer: Named): Promise<string> {
    const out = await this.send(
      rec,
      report,
      `Create account ${label} from OpenZeppelin’s smart-account code, rule 0 = one ed25519 key`,
      Operation.createCustomContract({
        address: Address.fromString(this.payer.publicKey()),
        wasmHash: fromHex(OZ_ACCOUNT_WASM_HASH),
        salt: randomSalt(),
        constructorArgs: [signersToScVal([signer.signer.signer]), xdr.ScVal.scvMap([])],
      }),
      [],
      'fee payer only',
    );
    return Address.fromScVal(out.returnValue!).toString();
  }

  private transfer(from: string, to: string, amount: bigint): xdr.Operation {
    return call(this.sac, 'transfer', [Address.fromString(from).toScVal(), Address.fromString(to).toScVal(), nativeToScVal(amount, { type: 'i128' })]);
  }

  private payFrom(account: string): xdr.Operation {
    return this.transfer(account, this.payer.publicKey(), PAYMENT_STROOPS);
  }

  /** Sends one transaction through the {@link Sender}, which never applies an action twice. */
  private async send(
    rec: Recorder,
    report: Report,
    label: string,
    operation: xdr.Operation,
    auth: readonly Authorization[],
    signedBy?: string,
  ): Promise<{ hash: string; returnValue: xdr.ScVal | undefined }> {
    const { record, sent } = await this.sender.send(`${this.step}:${label}`, label, operation, auth, report, this.signal, signedBy);
    rec.txs.push(record);
    return sent;
  }

  /** Signs the call and requires the testnet RPC's enforcing simulation to refuse it with `expected`. Nothing is sent. */
  private async expectRefusal(
    rec: Recorder,
    report: Report,
    label: string,
    expected: string,
    operation: xdr.Operation,
    auth: readonly { account: string; contextRuleIds: number; signers: readonly Named[] }[],
  ): Promise<void> {
    this.signal.throwIfAborted();
    report({ kind: 'refuse', text: `${label}: signing and asking testnet to check it…` });
    const authorizations = auth.map((a) => ({ account: a.account, contextRuleIds: a.contextRuleIds, signers: a.signers.map((n) => n.signer) }));
    let error: unknown;
    try {
      await prepareInvocation({ network: this.network, source: this.payer, operation, authorizations });
    } catch (e) {
      error = e;
    }
    if (error === undefined) throw new Error(`“${label}” was accepted, but it must be refused`);
    if (!(error instanceof SimulationError) || !error.includes(expected)) {
      throw new Error(`“${label}” failed, but not with ${expected}: ${describeError(error)}`);
    }
    rec.refusals.push({
      label,
      expected,
      observed: error.errors.length > 0 ? error.errors : [error.detail.split('\n', 1)[0] ?? ''],
      name: smartAccountErrorName(expected),
    });
  }

  /**
   * Funds a new account through Friendbot. Transport errors and HTTP 429
   * are retried with growing waits, shown as a status; if Friendbot is
   * still rate-limiting after the last attempt, says so.
   */
  private async fund(id: string, report: Report): Promise<void> {
    const { server } = this.network;
    try {
      await withRetry(
        async () => {
          this.signal.throwIfAborted();
          try {
            await server.fundAddress(id);
          } catch (e) {
            // A first attempt may have succeeded with its response lost.
            if (await this.accountExists(id)) return;
            throw e;
          }
        },
        {
          attempts: 4,
          initialDelayMs: 4000,
          retryable: (e) => isRateLimited(e) || isTransientError(e),
          sleep: this.sleep,
          onRetry: (e, _attempt, delayMs) =>
            report({
              kind: 'fund',
              text: isRateLimited(e)
                ? `Waiting for Friendbot, which is rate-limiting new accounts; trying again in ${Math.round(delayMs / 1000)} s…`
                : `Waiting for Friendbot; trying again in ${Math.round(delayMs / 1000)} s…`,
            }),
        },
      );
    } catch (e) {
      if (isRateLimited(e)) throw new FriendbotRateLimited();
      throw e;
    }
  }

  private async accountExists(id: string): Promise<boolean> {
    try {
      await loadAccount(this.network, id);
      return true;
    } catch (e) {
      if (e instanceof AccountNotFoundError) return false;
      throw e;
    }
  }

  private async wasmInstalled(hex: string): Promise<boolean> {
    this.signal.throwIfAborted();
    try {
      await withRpcRetry(() => this.network.server.getContractWasmByHash(fromHex(hex)));
      return true;
    } catch (e) {
      if (isNotFound(e)) return false;
      throw e;
    }
  }

  private async contractWasmHash(contract: string): Promise<string | undefined> {
    this.signal.throwIfAborted();
    try {
      return toHex(hash(await withRpcRetry(() => this.network.server.getContractWasmByContractId(contract))));
    } catch (e) {
      if (isNotFound(e)) return undefined;
      throw e;
    }
  }

  private read(contract: string, method: string, args: xdr.ScVal[]): Promise<xdr.ScVal> {
    this.signal.throwIfAborted();
    return simulateRead(this.network, this.payer.publicKey(), contract, method, args);
  }

  private async balance(id: string): Promise<bigint> {
    return BigInt(scValToNative(await this.read(this.sac, 'balance', [Address.fromString(id).toScVal()])) as bigint);
  }

  private async readA(rec: Recorder, report: Report): Promise<void> {
    report({ kind: 'read', text: 'Reading account A’s rules back from the chain…' });
    const account = this.need(this.accountA, 'account A');
    this.rulesA = await this.rules(account, [this.classicalSignerA(), this.mlDsaSignerA()]);
    this.balanceA = await this.balance(account);
    rec.checks.push(`Read back from the chain: account A has ${describeRules(this.rulesA)}.`);
  }

  private async readB(rec: Recorder, report: Report): Promise<void> {
    report({ kind: 'read', text: 'Reading account B’s rules back from the chain…' });
    const account = this.need(this.accountB, 'account B');
    this.rulesB = await this.rules(account, [this.classicalSignerB(), this.mlDsaSignerB()]);
    rec.checks.push(`Read back from the chain: account B has ${describeRules(this.rulesB)}.`);
  }

  /**
   * The account's rules as stored on chain. The account has no "list rules"
   * call and ids are not reused after a removal, so this asks for the rule
   * count and then for each id in turn, skipping ids that were removed.
   */
  private async rules(account: string, known: readonly Named[]): Promise<Rule[]> {
    const count = Number(scValToNative(await this.read(account, 'get_context_rules_count', [])));
    const found: Rule[] = [];
    for (let id = 0; found.length < count && id < count + 8; id++) {
      let value: xdr.ScVal;
      try {
        value = await this.read(account, 'get_context_rule', [xdr.ScVal.scvU32(id)]);
      } catch (e) {
        if (e instanceof SimulationError && e.includes(NOT_FOUND)) continue;
        throw e;
      }
      const rule = scValToNative(value) as { id: number; name: string; signers: unknown[] };
      found.push({ id: Number(rule.id), name: rule.name, signers: rule.signers.map((s) => labelSigner(s, known)) });
    }
    return found;
  }
}

function labelSigner(native: unknown, known: readonly Named[]): RuleSigner {
  if (Array.isArray(native) && native[0] === 'External' && native[2] instanceof Uint8Array) {
    const keyData = native[2];
    const verifier = String(native[1]);
    const match = known.find(
      (k) => k.signer.signer.kind === 'external' && k.signer.signer.verifier === verifier && toHex(k.signer.signer.keyData) === toHex(keyData),
    );
    const kind = verifier === OZ_ED25519_VERIFIER ? 'ed25519' : keyData.length === KEY_DATA_LENGTH && keyData[0] === 65 ? 'ML-DSA-65' : 'unknown';
    return { kind, label: match?.label ?? 'a key this page did not make', keyDataBytes: keyData.length };
  }
  return { kind: 'unknown', label: 'a signer of another kind', keyDataBytes: 0 };
}

function describeRules(rules: readonly Rule[]): string {
  if (rules.length === 0) return 'no rules';
  return rules.map((r) => `rule ${r.id} = [${r.signers.map((s) => s.kind).join(', ')}]`).join(' and ');
}

/**
 * A signer whose signature has one byte changed, 1000 bytes from the end:
 * inside the ML-DSA signature, past the public key, so the key still matches
 * the stored hash and the failure comes from the ML-DSA check itself.
 */
function corrupting(n: Named): Named {
  return {
    label: `${n.label} (one byte changed)`,
    signer: {
      signer: n.signer.signer,
      sign: async (digest) => {
        const sig = Uint8Array.from(await n.signer.sign(digest));
        sig[sig.length - 1000]! ^= 0x01;
        return sig;
      },
    },
  };
}

function call(contract: string, method: string, args: xdr.ScVal[]): xdr.Operation {
  return Operation.invokeContractFunction({ contract, function: method, args });
}

function randomSalt(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32));
}

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16));
}

function isNotFound(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 404;
}

function isRateLimited(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { response?: { status?: unknown } }).response?.status === 429;
}

/** A readable one-paragraph message for any error. */
export function describeError(e: unknown): string {
  if (e instanceof StepFailure || e instanceof PrerequisiteMissing || e instanceof FriendbotRateLimited || e instanceof SessionBusy) return e.message;
  if (e instanceof DOMException && e.name === 'AbortError') return 'Stopped: the session was started over.';
  if (isTransientError(e)) {
    return `Could not reach Stellar testnet (${e instanceof Error ? e.message : String(e)}). Check the connection and run the step again.`;
  }
  if (e instanceof SimulationError) {
    const named = e.errors.map((x) => {
      const n = smartAccountErrorName(x);
      return n ? `${x} (${n})` : x;
    });
    return `Testnet refused the simulation: ${e.detail.split('\n', 1)[0]}${named.length > 0 ? `. Errors reported: ${named.join(', ')}` : ''}.`;
  }
  if (e instanceof AccountNotFoundError) return `Testnet has no account ${e.address}.`;
  if (e instanceof Error) return e.message;
  return String(e);
}
