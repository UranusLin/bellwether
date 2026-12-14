/**
 * Helpers shared by the walkthrough's steps. A lane is one sequence of
 * transactions with its own fee payer, so lanes can run in parallel without
 * competing for sequence numbers.
 */
import { Address, Keypair, Operation, TransactionBuilder, BASE_FEE, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import {
  SimulationError,
  TransactionError,
  invoke,
  prepareInvocation,
  simulateRead,
  smartAccountErrorName,
  submitTransaction,
  type AccountAuthorization,
  type Network,
  type TransactionOutcome,
  withRetry,
  withRpcRetry,
} from '@bellwether/signer';
import type { rpc } from '@stellar/stellar-sdk';
import { EXPLORER_TX } from './config.js';
import type { Section } from './log.js';
import { formatStroops } from './report.js';
import type { Upstream } from './upstream.js';

export interface NegativeCheck {
  readonly name: string;
  /** The error the check requires, e.g. `Error(Contract, #3002)` or `txBadAuth`. */
  readonly expected: string;
  /**
   * What the failure actually reported: the host errors found in the
   * simulation's diagnostic events, or the transaction result code.
   */
  readonly observed: readonly string[];
}

export class Lane {
  readonly negativeChecks: NegativeCheck[] = [];
  /** The OpenZeppelin account Wasm and ed25519 verifier in use; set once resolved. */
  upstream!: Upstream;

  constructor(
    readonly network: Network,
    readonly payer: Keypair,
    public out: Section,
  ) {}

  print(line: string): void {
    this.out.print(line);
  }

  /** Sends a Soroban call, prints its hash, link and fee, and records it for the summary. */
  async send(
    step: string,
    operation: xdr.Operation,
    authorizations: readonly AccountAuthorization[] = [],
    source: Keypair = this.payer,
  ): Promise<TransactionOutcome> {
    const outcome = await invoke({ network: this.network, source, operation, authorizations });
    this.record(step, outcome);
    return outcome;
  }

  /** Builds, signs and sends a classic transaction with `source` as its source and only signer. */
  async sendClassic(step: string, source: Keypair, operations: readonly xdr.Operation[]): Promise<TransactionOutcome> {
    const tx = await this.classicTx(source, operations);
    const outcome = await submitTransaction(this.network, tx);
    this.record(step, outcome);
    return outcome;
  }

  async classicTx(source: Keypair, operations: readonly xdr.Operation[]) {
    const account = await withRpcRetry(() => this.network.server.getAccount(source.publicKey()));
    const builder = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: this.network.networkPassphrase });
    for (const op of operations) builder.addOperation(op);
    const tx = builder.setTimeout(120).build();
    tx.sign(source);
    return tx;
  }

  record(step: string, outcome: TransactionOutcome): void {
    this.out.rows.push({
      step,
      hash: outcome.hash,
      feeCharged: outcome.feeCharged,
      instructions: outcome.resources?.instructions,
    });
    const rent = outcome.rentFeeCharged ? `, of which rent ${formatStroops(outcome.rentFeeCharged)}` : '';
    this.print(`  ok    ${step}`);
    this.print(`        ${EXPLORER_TX}${outcome.hash}`);
    this.print(`        fee ${formatStroops(outcome.feeCharged)} stroops${rent}; ${outcome.envelopeBytes} bytes`);
  }

  /**
   * Simulates a call with `__check_auth` enforced and requires it to fail with
   * `expected`. Nothing is sent.
   */
  async refuse(name: string, expected: string, operation: xdr.Operation, authorizations: readonly AccountAuthorization[]): Promise<void> {
    try {
      await prepareInvocation({ network: this.network, source: this.payer, operation, authorizations });
    } catch (e) {
      if (e instanceof SimulationError && e.includes(expected)) {
        this.refused(name, expected, e.errors.length > 0 ? e.errors : [e.detail.split('\n', 1)[0] ?? ''], 'in simulation; nothing was sent');
        return;
      }
      throw new Error(`negative check "${name}" failed with an unexpected error (expected ${expected}): ${String(e)}`);
    }
    throw new Error(`negative check "${name}" was accepted, but it must be refused`);
  }

  /** Sends a classic transaction that the network must reject with `expected` (e.g. `txBadAuth`). */
  async refuseClassic(name: string, expected: string, source: Keypair, operations: readonly xdr.Operation[]): Promise<void> {
    try {
      await submitTransaction(this.network, await this.classicTx(source, operations));
    } catch (e) {
      if (e instanceof TransactionError && e.resultCode === expected) {
        this.refused(name, expected, [e.resultCode], 'by the network; nothing was applied');
        return;
      }
      throw new Error(`negative check "${name}" failed with an unexpected error (expected ${expected}): ${String(e)}`);
    }
    throw new Error(`negative check "${name}" was accepted, but it must be refused`);
  }

  private refused(name: string, expected: string, observed: readonly string[], where: string): void {
    this.negativeChecks.push({ name, expected, observed });
    const shown = observed.map((o) => {
      const named = smartAccountErrorName(o);
      return named ? `${o} = ${named}` : o;
    });
    this.print(`  ok    refused: ${name}`);
    this.print(`        ${shown.join(', ')}; ${where}`);
  }

  read(contract: string, method: string, args: xdr.ScVal[]): Promise<xdr.ScVal> {
    return simulateRead(this.network, this.payer.publicKey(), contract, method, args);
  }

  async balance(token: string, id: string): Promise<bigint> {
    return BigInt(scValToNative(await this.read(token, 'balance', [Address.fromString(id).toScVal()])) as bigint);
  }

  async ruleSummary(account: string, id: number): Promise<{ name: string; signers: number; policies: number }> {
    const rule = scValToNative(await this.read(account, 'get_context_rule', [xdr.ScVal.scvU32(id)])) as {
      name: string;
      signers: unknown[];
      policies: unknown[];
    };
    return { name: rule.name, signers: rule.signers.length, policies: rule.policies.length };
  }

  async ruleCount(account: string): Promise<number> {
    return Number(scValToNative(await this.read(account, 'get_context_rules_count', [])));
  }
}

export function call(contract: string, method: string, args: xdr.ScVal[]): xdr.Operation {
  return Operation.invokeContractFunction({ contract, function: method, args });
}

export function transfer(token: string, from: string, to: string, amount: bigint): xdr.Operation {
  return call(token, 'transfer', [addr(from), addr(to), i128(amount)]);
}

export function addr(id: string): xdr.ScVal {
  return Address.fromString(id).toScVal();
}

export function i128(n: bigint): xdr.ScVal {
  return nativeToScVal(n, { type: 'i128' });
}

export function randomSalt(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32));
}

/** Formats an amount with 7 decimals (XLM and classic assets). */
export function units(n: bigint): string {
  const sign = n < 0n ? '-' : '';
  const a = n < 0n ? -n : n;
  const frac = (a % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
  return `${sign}${a / 10_000_000n}${frac === '' ? '' : `.${frac}`}`;
}

export function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`check failed: ${message}`);
}

/**
 * Funds a new testnet account through Friendbot, with up to 3 attempts 2 and
 * 4 seconds apart. An account that already exists counts as funded, which
 * covers a first attempt that succeeded but whose response was lost.
 */
export async function fundAccount(server: rpc.Server, id: string): Promise<void> {
  await withRetry(
    async () => {
      try {
        await server.fundAddress(id);
      } catch (e) {
        if (/AlreadyExist/i.test(String(e)) || (await accountExists(server, id))) return;
        throw e;
      }
    },
    { attempts: 3, initialDelayMs: 2000 },
  );
}

async function accountExists(server: rpc.Server, id: string): Promise<boolean> {
  try {
    await server.getAccount(id);
    return true;
  } catch {
    return false;
  }
}
