/**
 * The OpenZeppelin contracts the walkthrough uses but does not own: the
 * v0.8.0 smart-account Wasm and an ed25519 verifier instance.
 *
 * Normally both are already on testnet (see config.ts) and are used as
 * deployed. If either is missing, for example after a testnet reset, the
 * walkthrough builds them from the pinned upstream source with
 * scripts/build-upstream-account.sh, uploads the account Wasm and deploys a
 * new verifier instance. `--local-upstream` forces that path, to test it.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Address, Operation, hash, rpc } from '@stellar/stellar-sdk';
import { fromHex, toHex, withRpcRetry } from '@bellwether/signer';
import { OZ_ACCOUNT_WASM_HASH, OZ_ED25519_VERIFIER, OZ_ED25519_VERIFIER_WASM_HASH } from './config.js';
import { randomSalt, type Lane } from './lane.js';
import { REPO_ROOT } from './verifier-wasm.js';

export interface Upstream {
  /** Wasm hash new smart accounts are deployed from. */
  readonly accountWasmHash: string;
  /** Address of the ed25519 verifier contract for classical signers. */
  readonly edVerifier: string;
}

interface LocalBuild {
  readonly commit: string;
  readonly accountWasm: Uint8Array;
  readonly edVerifierWasm: Uint8Array;
}

export async function resolveUpstream(lane: Lane, opts: { forceLocal: boolean }): Promise<Upstream> {
  const { server } = lane.network;
  let local: LocalBuild | undefined;
  const build = () => (local ??= buildLocal(lane));

  let accountWasmHash = OZ_ACCOUNT_WASM_HASH;
  if (!opts.forceLocal && (await wasmExists(server, OZ_ACCOUNT_WASM_HASH))) {
    lane.print(`  account Wasm       ${OZ_ACCOUNT_WASM_HASH}`);
    lane.print('                     OpenZeppelin v0.8.0 multisig smart-account example, the build Smart Account');
    lane.print('                     Kit recommends, already on testnet; used as deployed, not modified');
  } else {
    lane.print(
      opts.forceLocal
        ? '  --local-upstream: building the OpenZeppelin account from source instead of using testnet’s copy'
        : `  account Wasm ${OZ_ACCOUNT_WASM_HASH.slice(0, 8)}… is not on testnet; building it from the pinned upstream source`,
    );
    const b = build();
    accountWasmHash = toHex(hash(b.accountWasm));
    lane.print(`  account Wasm       ${accountWasmHash} (local build of OpenZeppelin v0.8.0 at ${b.commit.slice(0, 8)}, ${b.accountWasm.length} bytes)`);
    if (accountWasmHash !== OZ_ACCOUNT_WASM_HASH) {
      lane.print(`                     differs from the commonly deployed build ${OZ_ACCOUNT_WASM_HASH.slice(0, 8)}… (different Stellar CLI version)`);
    }
    if (!(await wasmExists(server, accountWasmHash))) {
      await lane.send('Upload the locally built OpenZeppelin account Wasm', Operation.uploadContractWasm({ wasm: b.accountWasm }));
    }
  }

  let edVerifier = OZ_ED25519_VERIFIER;
  const deployedHash = opts.forceLocal ? undefined : await contractWasmHash(server, OZ_ED25519_VERIFIER);
  if (deployedHash === OZ_ED25519_VERIFIER_WASM_HASH) {
    lane.print(`  ed25519 verifier   ${OZ_ED25519_VERIFIER} (OpenZeppelin, existing instance, Wasm ${deployedHash.slice(0, 8)}…)`);
  } else {
    if (!opts.forceLocal) {
      lane.print(`  ed25519 verifier ${OZ_ED25519_VERIFIER.slice(0, 8)}… is not on testnet with the expected code; deploying one from source`);
    }
    const b = build();
    const wasmHash = hash(b.edVerifierWasm);
    if (!(await wasmExists(server, toHex(wasmHash)))) {
      await lane.send('Upload the locally built OpenZeppelin ed25519 verifier Wasm', Operation.uploadContractWasm({ wasm: b.edVerifierWasm }));
    }
    const deployed = await lane.send(
      'Deploy an OpenZeppelin ed25519 verifier instance (local build)',
      Operation.createCustomContract({ address: Address.fromString(lane.payer.publicKey()), wasmHash, salt: randomSalt() }),
    );
    edVerifier = Address.fromScVal(deployed.returnValue!).toString();
    lane.print(`  ed25519 verifier   ${edVerifier} (new instance, local build of OpenZeppelin v0.8.0, Wasm ${toHex(wasmHash).slice(0, 8)}…)`);
  }
  return { accountWasmHash, edVerifier };
}

function buildLocal(lane: Lane): LocalBuild {
  lane.print('  Running scripts/build-upstream-account.sh (clones OpenZeppelin/stellar-contracts v0.8.0 into');
  lane.print('  .cache/upstream and builds it; the first time this takes a few minutes). Build output follows.');
  const r = spawnSync('bash', ['scripts/build-upstream-account.sh'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    timeout: 30 * 60 * 1000,
  });
  if (r.error !== undefined || r.status !== 0) {
    throw new Error(`scripts/build-upstream-account.sh failed (${r.error?.message ?? `exit ${r.status}`}); see its output above`);
  }
  const vars = Object.fromEntries(
    r.stdout
      .split('\n')
      .map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => [m[1]!, m[2]!]),
  );
  const need = (k: string) => {
    const v = vars[k];
    if (v === undefined) throw new Error(`scripts/build-upstream-account.sh did not print ${k}`);
    return v;
  };
  return {
    commit: need('UPSTREAM_COMMIT'),
    accountWasm: new Uint8Array(readFileSync(need('ACCOUNT_WASM'))),
    edVerifierWasm: new Uint8Array(readFileSync(need('ED25519_VERIFIER_WASM'))),
  };
}

export async function wasmExists(server: rpc.Server, wasmHashHex: string): Promise<boolean> {
  try {
    await withRpcRetry(() => server.getContractWasmByHash(fromHex(wasmHashHex)));
    return true;
  } catch (e) {
    // The SDK rejects with { code: 404 } when the code entry does not exist.
    if (isNotFound(e)) return false;
    throw e;
  }
}

/** The hash of a contract's code, or undefined if the contract does not exist. */
export async function contractWasmHash(server: rpc.Server, contract: string): Promise<string | undefined> {
  try {
    return toHex(hash(await withRpcRetry(() => server.getContractWasmByContractId(contract))));
  } catch (e) {
    if (isNotFound(e)) return undefined;
    throw e;
  }
}

function isNotFound(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 404;
}
