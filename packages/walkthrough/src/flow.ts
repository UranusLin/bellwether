/**
 * The walkthrough: on testnet, create a standard OpenZeppelin smart account
 * controlled by an ed25519 key, add an ML-DSA-65 key to it in one
 * transaction, and pay out of it with the ML-DSA key alone.
 *
 * Every run starts from nothing: new keys, a new fee payer from Friendbot, a
 * new verifier instance and a new account. Nothing is read from or written to
 * disk except the verifier Wasm that `stellar contract build` produces.
 */
import {
  Address,
  Asset,
  Keypair,
  Operation,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import {
  SimulationError,
  addContextRuleArgs,
  authDigest,
  authDigestPreimage,
  bytesEqual,
  fromHex,
  defaultContextType,
  ed25519Signer,
  generateMlDsaKey,
  invoke,
  mlDsaSigner,
  prepareInvocation,
  signersToScVal,
  simulateRead,
  toHex,
  type AccountSigner,
  type Network,
  type TransactionOutcome,
} from '@bellwether/signer';
import {
  EXPLORER_TX,
  FUNDING_STROOPS,
  NETWORK_PASSPHRASE,
  OZ_ACCOUNT_WASM_HASH,
  OZ_ED25519_VERIFIER,
  OZ_ED25519_VERIFIER_WASM_HASH,
  PAYMENT_STROOPS,
  RPC_URL,
} from './config.js';
import { formatStroops, type Row } from './report.js';
import { buildVerifierWasm } from './verifier-wasm.js';

export type Print = (line: string) => void;

export interface NegativeCheck {
  readonly name: string;
  readonly expected: string;
  /** The host error found in the simulation's error text. */
  readonly observed: string;
}

export interface WalkthroughResult {
  readonly feePayer: string;
  readonly recipient: string;
  readonly verifier: string;
  readonly verifierWasmHash: string;
  readonly account: string;
  readonly classicalRuleId: number;
  readonly mlDsaRuleId: number;
  readonly rows: readonly Row[];
  readonly negativeChecks: readonly NegativeCheck[];
  readonly accountBalanceBefore: bigint;
  readonly accountBalanceAfter: bigint;
  readonly recipientReceived: bigint;
}

/** Error codes from OpenZeppelin stellar-accounts v0.8.0 `SmartAccountError`. */
const CONTEXT_RULE_NOT_FOUND = 'Error(Contract, #3000)';
const UNVALIDATED_CONTEXT = 'Error(Contract, #3002)';
/** What the host raises for a well-formed but invalid ML-DSA signature. */
const ML_DSA_INVALID = 'Error(Crypto, InvalidInput)';

export async function runWalkthrough(print: Print): Promise<WalkthroughResult> {
  const network: Network = { server: new rpc.Server(RPC_URL), networkPassphrase: NETWORK_PASSPHRASE };
  const { server } = network;
  const rows: Row[] = [];
  const negativeChecks: NegativeCheck[] = [];
  const sac = Asset.native().contractId(NETWORK_PASSPHRASE);

  const record = (step: string, outcome: TransactionOutcome) => {
    rows.push({ step, hash: outcome.hash, feeCharged: outcome.feeCharged, instructions: outcome.resources.instructions });
    const rent = outcome.rentFeeCharged ? `, of which rent ${formatStroops(outcome.rentFeeCharged)}` : '';
    print(`  ok    tx ${outcome.hash}`);
    print(`        ${EXPLORER_TX}${outcome.hash}`);
    print(`        fee ${formatStroops(outcome.feeCharged)} stroops${rent}; ${outcome.envelopeBytes} bytes`);
  };

  const expectRefused = async (name: string, expected: string, attempt: () => Promise<unknown>) => {
    try {
      await attempt();
    } catch (e) {
      if (e instanceof SimulationError && e.includes(expected)) {
        negativeChecks.push({ name, expected, observed: expected });
        print(`  ok    refused as expected: ${name}`);
        print(`        simulation failed with ${expected}; nothing was sent`);
        return;
      }
      throw new Error(`negative check "${name}" failed with an unexpected error (expected ${expected}): ${String(e)}`);
    }
    throw new Error(`negative check "${name}" was accepted, but it must be refused`);
  };

  // ---------------------------------------------------------------- setup
  print('Setup');
  const wasm = buildVerifierWasm();
  const verifierWasmHash = toHex(hash(wasm));
  print(`  verifier Wasm        ${verifierWasmHash} (${wasm.length} bytes, stellar contract build)`);

  const feePayer = Keypair.random();
  const recipient = Keypair.random();
  await Promise.all([server.fundAddress(feePayer.publicKey()), server.fundAddress(recipient.publicKey())]);
  print(`  fee payer            ${feePayer.publicKey()} (new, funded by Friendbot)`);
  print(`  payment recipient    ${recipient.publicKey()} (new, funded by Friendbot)`);

  await requireWasm(server, OZ_ACCOUNT_WASM_HASH, 'OpenZeppelin v0.8.0 account');
  print(`  account Wasm         ${OZ_ACCOUNT_WASM_HASH} (OpenZeppelin stellar-accounts v0.8.0, on testnet)`);
  const edVerifierHash = toHex(hash(await server.getContractWasmByContractId(OZ_ED25519_VERIFIER)));
  if (edVerifierHash !== OZ_ED25519_VERIFIER_WASM_HASH) {
    throw new Error(`${OZ_ED25519_VERIFIER} runs Wasm ${edVerifierHash}, not OpenZeppelin's ed25519 verifier`);
  }
  print(`  ed25519 verifier     ${OZ_ED25519_VERIFIER} (OpenZeppelin, existing instance, Wasm ${edVerifierHash.slice(0, 8)}…)`);

  if (!(await wasmExists(server, verifierWasmHash))) {
    print('  verifier Wasm is not on testnet yet; uploading it');
    record('Setup: upload verifier Wasm', await invoke({ network, source: feePayer, operation: Operation.uploadContractWasm({ wasm }) }));
  }
  const deployVerifier = await invoke({
    network,
    source: feePayer,
    operation: Operation.createCustomContract({
      address: Address.fromString(feePayer.publicKey()),
      wasmHash: hash(wasm),
      salt: randomSalt(),
    }),
  });
  const verifier = addressOf(deployVerifier.returnValue);
  print(`  ML-DSA verifier      ${verifier} (new instance of the Bellwether verifier)`);
  record('Setup: deploy ML-DSA verifier', deployVerifier);

  const classicalKey = Keypair.random();
  const classical = ed25519Signer(OZ_ED25519_VERIFIER, classicalKey);
  const mlDsaKey = generateMlDsaKey(65);
  const quantumSafe = mlDsaSigner(verifier, mlDsaKey);

  // --------------------------------------------------------------- step 1
  print('');
  print('Step 1. Create a standard OpenZeppelin smart account controlled by an ed25519 key');
  const createAccount = await invoke({
    network,
    source: feePayer,
    operation: Operation.createCustomContract({
      address: Address.fromString(feePayer.publicKey()),
      wasmHash: fromHex(OZ_ACCOUNT_WASM_HASH),
      salt: randomSalt(),
      constructorArgs: [signersToScVal([classical.signer]), xdr.ScVal.scvMap([])],
    }),
  });
  const account = addressOf(createAccount.returnValue);
  print(`  account              ${account}`);
  print(`  classical signer     External(OpenZeppelin ed25519 verifier, ${toHex(classicalKey.rawPublicKey())})`);
  record('1. Create account (ed25519 signer)', createAccount);

  const classicalRuleId = 0;
  const rule0 = await readRule(network, feePayer.publicKey(), account, classicalRuleId);
  assert(rule0.signers === 1 && rule0.policies === 0, `rule 0 should hold one signer and no policies, got ${JSON.stringify(rule0)}`);
  print(`  check rule ${classicalRuleId} "${rule0.name}": ${rule0.signers} signer (ed25519), no policies, so that signer must sign`);

  const samplePayload = crypto.getRandomValues(new Uint8Array(32));
  const onChainDigest = await simulateRead(network, feePayer.publicKey(), account, 'auth_digest', [
    authDigestPreimage(account, samplePayload, [classicalRuleId]),
  ]);
  assert(
    bytesEqual(scValToNative(onChainDigest) as Uint8Array, authDigest(account, samplePayload, [classicalRuleId])),
    'the local auth digest differs from the account’s auth_digest',
  );
  print('  check the local auth digest equals the account’s own auth_digest for a random payload');

  const fund = await invoke({
    network,
    source: feePayer,
    operation: sacTransfer(sac, feePayer.publicKey(), account, FUNDING_STROOPS),
  });
  print(`  funded the account with ${xlm(FUNDING_STROOPS)} test XLM from the fee payer`);
  record('Setup: fund account', fund);

  await expectRefused('an ML-DSA key that is not registered yet cannot pay', CONTEXT_RULE_NOT_FOUND, () =>
    prepareInvocation({
      network,
      source: feePayer,
      operation: sacTransfer(sac, account, recipient.publicKey(), PAYMENT_STROOPS),
      authorizations: [{ account, contextRuleIds: classicalRuleId + 1, signers: [quantumSafe] }],
    }),
  );

  // --------------------------------------------------------------- step 2
  print('');
  print('Step 2. Add an ML-DSA-65 key to the live account in one transaction, signed by the ed25519 key');
  const addRule = await invoke({
    network,
    source: feePayer,
    operation: Operation.invokeContractFunction({
      contract: account,
      function: 'add_context_rule',
      args: addContextRuleArgs({ contextType: defaultContextType(), name: 'ml-dsa-65', signers: [quantumSafe.signer] }),
    }),
    authorizations: [{ account, contextRuleIds: classicalRuleId, signers: [classical] }],
  });
  const added = scValToNative(requireValue(addRule.returnValue)) as { id: number; name: string };
  const mlDsaRuleId = Number(added.id);
  print(`  new rule ${mlDsaRuleId} "${added.name}": Default context, one signer External(${verifier.slice(0, 8)}…, 65 ‖ sha256(pk)), no policies`);
  record('2. Add ML-DSA-65 rule (ed25519 signs)', addRule);

  const rule1 = await readRule(network, feePayer.publicKey(), account, mlDsaRuleId);
  assert(rule1.signers === 1 && rule1.policies === 0, `rule ${mlDsaRuleId} should hold one signer, got ${JSON.stringify(rule1)}`);

  await expectRefused(`the ML-DSA key cannot use the classical rule ${classicalRuleId}`, UNVALIDATED_CONTEXT, () =>
    prepareInvocation({
      network,
      source: feePayer,
      operation: sacTransfer(sac, account, recipient.publicKey(), PAYMENT_STROOPS),
      authorizations: [{ account, contextRuleIds: classicalRuleId, signers: [quantumSafe] }],
    }),
  );

  // --------------------------------------------------------------- step 3
  print('');
  print(`Step 3. Pay ${xlm(PAYMENT_STROOPS)} XLM out of the account with the ML-DSA key alone`);
  const balance = (id: string) => sacBalance(network, feePayer.publicKey(), sac, id);
  const accountBalanceBefore = await balance(account);
  const recipientBefore = await balance(recipient.publicKey());

  await expectRefused('a corrupted ML-DSA signature is rejected', ML_DSA_INVALID, () =>
    prepareInvocation({
      network,
      source: feePayer,
      operation: sacTransfer(sac, account, recipient.publicKey(), PAYMENT_STROOPS),
      authorizations: [{ account, contextRuleIds: mlDsaRuleId, signers: [corrupting(quantumSafe)] }],
    }),
  );

  const pay = await invoke({
    network,
    source: feePayer,
    operation: sacTransfer(sac, account, recipient.publicKey(), PAYMENT_STROOPS),
    authorizations: [{ account, contextRuleIds: mlDsaRuleId, signers: [quantumSafe] }],
  });
  record('3. Pay 1 XLM, ML-DSA key alone', pay);

  const payAgain = await invoke({
    network,
    source: feePayer,
    operation: sacTransfer(sac, account, recipient.publicKey(), PAYMENT_STROOPS),
    authorizations: [{ account, contextRuleIds: mlDsaRuleId, signers: [quantumSafe] }],
  });
  print('  paid a second time, to show the cost once the account’s storage is warm');
  record('3. Pay 1 XLM again (steady state)', payAgain);

  const accountBalanceAfter = await balance(account);
  const recipientReceived = (await balance(recipient.publicKey())) - recipientBefore;
  assert(accountBalanceBefore - accountBalanceAfter === 2n * PAYMENT_STROOPS, 'the account balance did not drop by the two payments');
  assert(recipientReceived === 2n * PAYMENT_STROOPS, 'the recipient did not receive the two payments');
  print(
    `  check account balance ${xlm(accountBalanceBefore)} → ${xlm(accountBalanceAfter)} XLM; recipient received ${xlm(recipientReceived)} XLM`,
  );

  return {
    feePayer: feePayer.publicKey(),
    recipient: recipient.publicKey(),
    verifier,
    verifierWasmHash,
    account,
    classicalRuleId,
    mlDsaRuleId,
    rows,
    negativeChecks,
    accountBalanceBefore,
    accountBalanceAfter,
    recipientReceived,
  };
}

/**
 * A signer whose signature data has one byte flipped inside the ML-DSA
 * signature (1000 bytes from the end: past the public key for every
 * parameter set), so the public key still matches the stored hash and the
 * failure comes from the ML-DSA check itself.
 */
function corrupting(signer: AccountSigner): AccountSigner {
  return {
    signer: signer.signer,
    sign: async (digest) => {
      const sig = Uint8Array.from(await signer.sign(digest));
      sig[sig.length - 1000]! ^= 0x01;
      return sig;
    },
  };
}

function sacTransfer(sac: string, from: string, to: string, stroops: bigint): xdr.Operation {
  return Operation.invokeContractFunction({
    contract: sac,
    function: 'transfer',
    args: [Address.fromString(from).toScVal(), Address.fromString(to).toScVal(), nativeToScVal(stroops, { type: 'i128' })],
  });
}

async function sacBalance(network: Network, source: string, sac: string, id: string): Promise<bigint> {
  const v = await simulateRead(network, source, sac, 'balance', [Address.fromString(id).toScVal()]);
  return BigInt(scValToNative(v) as bigint);
}

async function readRule(network: Network, source: string, account: string, id: number) {
  const v = await simulateRead(network, source, account, 'get_context_rule', [xdr.ScVal.scvU32(id)]);
  const rule = scValToNative(v) as { name: string; signers: unknown[]; policies: unknown[] };
  return { name: rule.name, signers: rule.signers.length, policies: rule.policies.length };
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

function addressOf(v: xdr.ScVal | undefined): string {
  return Address.fromScVal(requireValue(v)).toString();
}

function requireValue(v: xdr.ScVal | undefined): xdr.ScVal {
  if (v === undefined) throw new Error('the transaction returned no value');
  return v;
}

function randomSalt(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32));
}

function xlm(stroops: bigint): string {
  const whole = stroops / 10_000_000n;
  const frac = (stroops % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
  return frac === '' ? whole.toString() : `${whole}.${frac}`;
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`check failed: ${message}`);
}
