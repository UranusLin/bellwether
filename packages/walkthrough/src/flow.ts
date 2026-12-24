/**
 * The walkthrough on Stellar testnet.
 *
 * Steps 1–3 (account A): create a standard OpenZeppelin smart account with
 * an ed25519 key, add an ML-DSA-65 key in one transaction, pay with the
 * ML-DSA key alone. Step 4 (account B): move to a hybrid rule that needs both
 * keys. Step 5 (account A): retire the ed25519 key. Step 6: account A
 * administers a new asset. Step 7: costs by signing mode. Step 8 (account M):
 * the same signer through the ML-DSA verifier Manatee Wallet deployed.
 *
 * Every run starts from nothing: new keys, new accounts funded by Friendbot,
 * a new verifier instance. Accounts A, B, C and M and the issuer set-up use
 * separate fee payers and run in parallel; output is printed in step order.
 */
import { Asset, Keypair, Operation, Address, hash, rpc } from '@stellar/stellar-sdk';
import { toHex, type Network } from '@bellwether/signer';
import { NETWORK_PASSPHRASE, RPC_URL } from './config.js';
import { breakdownTable, costNotes, costRows, costTable, manateeCostRows, scratchAccountC, type CostRow } from './costs.js';
import { prepareIssuer, type IssuedAsset, type PreparedAsset } from './issuer.js';
import { Lane, fundAccount, randomSalt, type NegativeCheck } from './lane.js';
import { OrderedLog, type Print } from './log.js';
import { storyM, type StoryM } from './manatee.js';
import type { Row } from './report.js';
import { storyA, type StoryA } from './story-a.js';
import { storyB, type StoryB } from './story-b.js';
import { resolveUpstream, wasmExists, type Upstream } from './upstream.js';
import { buildVerifierWasm } from './verifier-wasm.js';

export type { Print } from './log.js';
export type { NegativeCheck } from './lane.js';

export interface WalkthroughResult {
  readonly upstream: Upstream;
  readonly verifier: string;
  readonly verifierWasmHash: string;
  readonly a: StoryA;
  readonly b?: StoryB;
  /** Undefined in a quick run, and when Manatee Wallet's verifier is not on testnet. */
  readonly m?: StoryM;
  readonly asset?: IssuedAsset;
  readonly costs?: readonly CostRow[];
  /** The same measurements from step 8; undefined when it did not run. */
  readonly manateeCosts?: readonly CostRow[];
  readonly rows: readonly Row[];
  readonly negativeChecks: readonly NegativeCheck[];
}

export async function runWalkthrough(
  print: Print,
  opts: { quick?: boolean; localUpstream?: boolean } = {},
): Promise<WalkthroughResult> {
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
  const s8 = full ? log.section("Step 8. Interop: the same signer through Manatee Wallet's deployed verifier, on a new account M") : undefined;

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
      payerM: Keypair.random(),
      issuer: Keypair.random(),
      holder: Keypair.random(),
    };
    const toFund = full ? Object.values(keys) : [keys.payerA, keys.recipient];
    await Promise.all(toFund.map((k) => fundAccount(server, k.publicKey())));
    setup.print(`  funded ${toFund.length} new testnet accounts through Friendbot (fee payers, recipient${full ? ', issuer, holder' : ''})`);

    const laneA = new Lane(network, keys.payerA, setup);
    lanes.push(laneA);
    const upstream = await resolveUpstream(laneA, { forceLocal: opts.localUpstream ?? false });
    laneA.upstream = upstream;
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
    let issuerTask: Promise<PreparedAsset> | undefined;
    const laneI = new Lane(network, keys.issuer, s6 ?? setup);
    laneI.upstream = upstream;
    if (full) {
      lanes.push(laneI);
      issuerTask = prepareIssuer(laneI, keys.holder);
      issuerTask.catch(() => {});
    }

    const taskA = storyA(laneA, { s1, s2, s3, s5, s6 }, {
      verifier,
      sac,
      recipient: keys.recipient.publicKey(),
      issuer: issuerTask === undefined ? undefined : () => issuerTask!,
    });

    let taskB: Promise<StoryB> | undefined;
    let taskC: ReturnType<typeof scratchAccountC> | undefined;
    let taskM: Promise<StoryM | undefined> | undefined;
    if (full) {
      const laneB = new Lane(network, keys.payerB, s4!);
      const laneC = new Lane(network, keys.payerC, s7!);
      const laneM = new Lane(network, keys.payerM, s8!);
      laneB.upstream = upstream;
      laneC.upstream = upstream;
      laneM.upstream = upstream;
      lanes.push(laneB, laneC, laneM);
      taskB = storyB(laneB, s4!, { verifier, sac });
      taskC = scratchAccountC(laneC, s7!, { verifier, sac });
      taskM = storyM(laneM, s8!, { sac });
    }

    const settled = await Promise.allSettled([taskA, taskB, taskC, taskM, issuerTask]);
    const failure = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failure !== undefined) throw failure.reason;

    const a = await taskA;
    let costs: CostRow[] | undefined;
    let manateeCosts: CostRow[] | undefined;
    if (full) {
      const b = (await taskB)!;
      const c = (await taskC)!;
      costs = await costRows(server, { ed25519: b.ed25519Payments, m44: c.m44, m65: a.mlDsaPayments, m87: c.m87, hybrid: b.hybridPayments });
      const m = await taskM;
      if (m !== undefined) manateeCosts = await manateeCostRows(server, m.payments);
      const allCosts = [...costs, ...(manateeCosts ?? [])];
      s7!.print('');
      for (const line of costTable(allCosts).split('\n')) s7!.print(`  ${line}`);
      s7!.print('');
      s7!.print('  Steady-state fee by part (stroops):');
      for (const line of breakdownTable(allCosts).split('\n')) s7!.print(`  ${line}`);
      s7!.print('');
      for (const line of costNotes(allCosts)) s7!.print(`  ${line}`);
      s7!.finish();
    }

    return {
      upstream,
      verifier,
      verifierWasmHash,
      a,
      b: taskB === undefined ? undefined : await taskB,
      m: await taskM,
      asset: issuerTask === undefined ? undefined : publicAsset(await issuerTask),
      costs,
      manateeCosts,
      rows: log.rows,
      negativeChecks: lanes.flatMap((l) => l.negativeChecks),
    };
  } finally {
    log.drain();
  }
}

/** The asset's public facts, without the issuer's key. */
function publicAsset(p: PreparedAsset): IssuedAsset {
  return { code: p.code, issuer: p.issuer, sac: p.sac, holder: p.holder };
}
