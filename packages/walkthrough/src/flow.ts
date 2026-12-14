/**
 * The walkthrough on Stellar testnet.
 *
 * Steps 1–3 (account A): create a standard OpenZeppelin smart account with
 * an ed25519 key, add an ML-DSA-65 key in one transaction, pay with the
 * ML-DSA key alone. Step 4 (account B): move to a hybrid rule that needs both
 * keys. Step 5 (account A): retire the ed25519 key. Step 6: account A
 * administers a new asset. Step 7: costs by signing mode.
 *
 * Every run starts from nothing: new keys, new accounts funded by Friendbot,
 * a new verifier instance. Accounts A, B and C and the issuer set-up use
 * separate fee payers and run in parallel; output is printed in step order.
 */
import { Asset, Keypair, Operation, Address, hash, rpc } from '@stellar/stellar-sdk';
import { toHex, type Network } from '@bellwether/signer';
import {
  NETWORK_PASSPHRASE,
  OZ_ACCOUNT_WASM_HASH,
  OZ_ED25519_VERIFIER,
  OZ_ED25519_VERIFIER_WASM_HASH,
  RPC_URL,
} from './config.js';
import { costRows, costTable, COST_NOTES, scratchAccountC, type CostRow } from './costs.js';
import { prepareIssuer, type IssuedAsset } from './issuer.js';
import { Lane, fundAccount, randomSalt, type NegativeCheck } from './lane.js';
import { OrderedLog, type Print } from './log.js';
import type { Row } from './report.js';
import { storyA, fromHex, type StoryA } from './story-a.js';
import { storyB, type StoryB } from './story-b.js';
import { buildVerifierWasm } from './verifier-wasm.js';

export type { Print } from './log.js';
export type { NegativeCheck } from './lane.js';

export interface WalkthroughResult {
  readonly verifier: string;
  readonly verifierWasmHash: string;
  readonly a: StoryA;
  readonly b?: StoryB;
  readonly asset?: IssuedAsset;
  readonly costs?: readonly CostRow[];
  readonly rows: readonly Row[];
  readonly negativeChecks: readonly NegativeCheck[];
}

export async function runWalkthrough(print: Print, opts: { quick?: boolean } = {}): Promise<WalkthroughResult> {
  const network: Network = { server: new rpc.Server(RPC_URL), networkPassphrase: NETWORK_PASSPHRASE };
  const { server } = network;
  const full = !opts.quick;
  const sac = Asset.native().contractId(NETWORK_PASSPHRASE);
  const log = new OrderedLog(print);

  const setup = log.section('Setup');
  const s1 = log.section('Step 1. Account A: a standard OpenZeppelin smart account controlled by an ed25519 key');
  const s2 = log.section('Step 2. Account A: add an ML-DSA-65 key in one transaction, signed by the ed25519 key');
  const s3 = log.section('Step 3. Account A: pay with the ML-DSA key alone');
  const s4 = full ? log.section('Step 4. Hybrid mode, on a second account B: one rule that needs both keys') : undefined;
  const s5 = full ? log.section('Step 5. Account A: retire the ed25519 key, so only the ML-DSA key remains') : undefined;
  const s6 = full ? log.section('Step 6. Issuer: account A becomes the admin of a new asset, authorized by ML-DSA') : undefined;
  const s7 = full ? log.section('Step 7. Costs measured in this run') : undefined;

  const lanes: Lane[] = [];
  try {
    // -------------------------------------------------------------- setup
    const wasm = buildVerifierWasm((line) => setup.print(line));
    const verifierWasmHash = toHex(hash(wasm));
    setup.print(`  verifier Wasm      ${verifierWasmHash} (${wasm.length} bytes, stellar contract build)`);

    const keys = {
      payerA: Keypair.random(),
      recipient: Keypair.random(),
      payerB: Keypair.random(),
      payerC: Keypair.random(),
      issuer: Keypair.random(),
      holder: Keypair.random(),
    };
    const toFund = full ? Object.values(keys) : [keys.payerA, keys.recipient];
    await Promise.all(toFund.map((k) => fundAccount(server, k.publicKey())));
    setup.print(`  funded ${toFund.length} new testnet accounts through Friendbot (fee payers, recipient${full ? ', issuer, holder' : ''})`);

    await requireWasm(server, OZ_ACCOUNT_WASM_HASH, 'OpenZeppelin v0.8.0 account');
    setup.print(`  account Wasm       ${OZ_ACCOUNT_WASM_HASH} (OpenZeppelin v0.8.0, already on testnet)`);
    const edHash = toHex(hash(await server.getContractWasmByContractId(OZ_ED25519_VERIFIER)));
    if (edHash !== OZ_ED25519_VERIFIER_WASM_HASH) throw new Error(`${OZ_ED25519_VERIFIER} runs Wasm ${edHash}, not OpenZeppelin's ed25519 verifier`);
    setup.print(`  ed25519 verifier   ${OZ_ED25519_VERIFIER} (OpenZeppelin, existing instance, Wasm ${edHash.slice(0, 8)}…)`);

    const laneA = new Lane(network, keys.payerA, setup);
    lanes.push(laneA);
    if (!(await wasmExists(server, verifierWasmHash))) {
      await laneA.send('Upload the verifier Wasm', Operation.uploadContractWasm({ wasm }));
    }
    const deployed = await laneA.send(
      'Deploy a new Bellwether verifier instance',
      Operation.createCustomContract({ address: Address.fromString(keys.payerA.publicKey()), wasmHash: hash(wasm), salt: randomSalt() }),
    );
    const verifier = Address.fromScVal(deployed.returnValue!).toString();
    setup.print(`        ML-DSA verifier = ${verifier}`);
    setup.finish();

    // -------------------------------------------------------------- lanes
    let accountA!: (a: string) => void;
    let accountAFailed!: (e: unknown) => void;
    const accountAAddress = new Promise<string>((resolve, reject) => {
      accountA = resolve;
      accountAFailed = reject;
    });
    accountAAddress.catch(() => {});

    let issuerTask: Promise<IssuedAsset> | undefined;
    const laneI = new Lane(network, keys.issuer, s6 ?? setup);
    if (full) {
      lanes.push(laneI);
      issuerTask = prepareIssuer(laneI, keys.holder, accountAAddress);
      issuerTask.catch(() => {});
    }

    const taskA = storyA(laneA, { s1, s2, s3, s5, s6 }, {
      verifier,
      sac,
      recipient: keys.recipient.publicKey(),
      onAccount: accountA,
      issuer: issuerTask === undefined ? undefined : () => issuerTask!,
    }).catch((e: unknown) => {
      accountAFailed(e);
      throw e;
    });

    let taskB: Promise<StoryB> | undefined;
    let taskC: ReturnType<typeof scratchAccountC> | undefined;
    if (full) {
      const laneB = new Lane(network, keys.payerB, s4!);
      const laneC = new Lane(network, keys.payerC, s7!);
      lanes.push(laneB, laneC);
      taskB = storyB(laneB, s4!, { verifier, sac });
      taskC = scratchAccountC(laneC, s7!, { verifier, sac });
    }

    const settled = await Promise.allSettled([taskA, taskB, taskC, issuerTask]);
    const failure = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failure !== undefined) throw failure.reason;

    const a = await taskA;
    let costs: CostRow[] | undefined;
    if (full) {
      const b = (await taskB)!;
      const c = (await taskC)!;
      costs = costRows({ ed25519: b.ed25519Payments, m44: c.m44, m65: a.mlDsaPayments, m87: c.m87, hybrid: b.hybridPayments });
      s7!.print('');
      for (const line of costTable(costs).split('\n')) s7!.print(`  ${line}`);
      s7!.print('');
      for (const line of COST_NOTES) s7!.print(`  ${line}`);
      s7!.finish();
    }

    return {
      verifier,
      verifierWasmHash,
      a,
      b: taskB === undefined ? undefined : await taskB,
      asset: issuerTask === undefined ? undefined : await issuerTask,
      costs,
      rows: log.rows,
      negativeChecks: lanes.flatMap((l) => l.negativeChecks),
    };
  } finally {
    log.drain();
  }
}

async function wasmExists(server: rpc.Server, wasmHashHex: string): Promise<boolean> {
  try {
    await server.getContractWasmByHash(fromHex(wasmHashHex));
    return true;
  } catch (e) {
    // The SDK rejects with { code: 404 } when the code entry does not exist.
    // Any other error is a real failure.
    if (typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 404) return false;
    throw e;
  }
}

async function requireWasm(server: rpc.Server, wasmHashHex: string, what: string): Promise<void> {
  if (!(await wasmExists(server, wasmHashHex))) {
    throw new Error(`the ${what} Wasm ${wasmHashHex} is not on testnet (was testnet reset?)`);
  }
}
