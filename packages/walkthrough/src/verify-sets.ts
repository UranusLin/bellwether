/**
 * `pnpm verify-sets`: deploys a new instance of the Bellwether verifier on
 * testnet and calls its `verify` once for each parameter set (ML-DSA-44, 65
 * and 87) in a real transaction, with a new key and a random 32-byte digest.
 * Prints the transaction hash, the fee charged and the declared instructions
 * per set. Exits with status 1 on any failure.
 *
 * This calls the verifier directly, without a smart account, so the numbers
 * isolate the cost of one verification of each size.
 */
import { Address, Keypair, Operation, hash, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import {
  PARAMETER_SETS,
  generateMlDsaKey,
  invoke,
  keyData,
  signDigest,
  toHex,
  withRpcRetry,
  type Network,
  type TransactionOutcome,
} from '@bellwether/signer';
import { EXPLORER_TX, NETWORK_PASSPHRASE, RPC_URL } from './config.js';
import { fundAccount } from './lane.js';
import { formatStroops, table } from './report.js';
import { buildVerifierWasm } from './verifier-wasm.js';

const network: Network = { server: new rpc.Server(RPC_URL), networkPassphrase: NETWORK_PASSPHRASE };

try {
  const wasm = buildVerifierWasm();
  const wasmHash = hash(wasm);
  console.log(`verifier Wasm  ${toHex(wasmHash)} (${wasm.length} bytes)`);

  const payer = Keypair.random();
  await fundAccount(network.server, payer.publicKey());
  console.log(`fee payer      ${payer.publicKey()} (new, funded by Friendbot)`);

  if (!(await codeExists(wasmHash))) {
    const up = await invoke({ network, source: payer, operation: Operation.uploadContractWasm({ wasm }) });
    console.log(`uploaded       ${up.hash}`);
  }
  const deployed = await invoke({
    network,
    source: payer,
    operation: Operation.createCustomContract({
      address: Address.fromString(payer.publicKey()),
      wasmHash,
      salt: crypto.getRandomValues(new Uint8Array(32)),
    }),
  });
  const verifier = Address.fromScVal(deployed.returnValue!).toString();
  console.log(`verifier       ${verifier} (new instance)`);
  console.log('');

  const rows: string[][] = [];
  for (const set of PARAMETER_SETS) {
    const key = generateMlDsaKey(set);
    const digest = crypto.getRandomValues(new Uint8Array(32));
    const sigData = signDigest(key.secretKey, digest);
    const outcome: TransactionOutcome = await invoke({
      network,
      source: payer,
      operation: Operation.invokeContractFunction({
        contract: verifier,
        function: 'verify',
        args: [xdr.ScVal.scvBytes(digest), xdr.ScVal.scvBytes(keyData(key.publicKey, set)), xdr.ScVal.scvBytes(sigData)],
      }),
    });
    if (outcome.returnValue === undefined || scValToNative(outcome.returnValue) !== true) {
      throw new Error(`ML-DSA-${set}: verify did not return true`);
    }
    console.log(`ML-DSA-${set}  verify returned true  ${EXPLORER_TX}${outcome.hash}`);
    rows.push([
      `ML-DSA-${set}`,
      String(sigData.length),
      outcome.hash,
      formatStroops(outcome.feeCharged),
      outcome.resources ? formatStroops(BigInt(outcome.resources.instructions)) : "-",
      String(outcome.envelopeBytes),
    ]);
  }

  console.log('');
  console.log(table(['Set', 'sig_data bytes', 'Transaction hash', 'Fee (stroops)', 'Instructions', 'Envelope bytes'], rows, [1, 3, 4, 5]));
  console.log('');
  console.log('Instructions are the budget declared from simulation, not a measurement.');
} catch (e) {
  console.error('FAILED:', e instanceof Error ? e.message : e);
  process.exitCode = 1;
}

async function codeExists(wasmHash: Uint8Array): Promise<boolean> {
  try {
    await withRpcRetry(() => network.server.getContractWasmByHash(wasmHash));
    return true;
  } catch (e) {
    if (typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 404) return false;
    throw e;
  }
}
