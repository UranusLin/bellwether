/**
 * Spike: can the signer package authorize a payment through another team's
 * ML-DSA verifier? Uses the Manatee Wallet ML-DSA verifier already deployed
 * on testnet, on the same OpenZeppelin smart account as the walkthrough.
 *
 *   pnpm --filter @bellwether/walkthrough exec tsx src/interop-manatee.ts
 *
 * Written only against Manatee's published formats (`spec/formats.md` in
 * lightsail-network/manatee-wallet at commit 12c0f889, sections 5, 6 and 12).
 */
import { Asset, Keypair, hash, rpc } from '@stellar/stellar-sdk';
import {
  concatBytes,
  ed25519Signer,
  generateMlDsaKey,
  mlDsaSigner,
  signDigest,
  toHex,
  withRpcRetry,
  type AccountSigner,
  type MlDsaKeyPair,
  type Network,
} from '@bellwether/signer';
import { NETWORK_PASSPHRASE, PAYMENT_STROOPS, RPC_URL } from './config.js';
import { Lane, check, fundAccount, transfer, units } from './lane.js';
import { OrderedLog } from './log.js';
import { ML_DSA_INVALID, addRule, corrupting, createAccount } from './story-a.js';
import { resolveUpstream } from './upstream.js';

/** Section 12: the testnet ML-DSA verifier and its Wasm hash. */
const MANATEE_VERIFIER = 'CANJ3PIMAOBUEIJRQN7FZ2MHUISKQH7PDXHU4L5HLRMK6HSUSFTB6J43';
const MANATEE_VERIFIER_WASM_HASH = '041be009d865a6e1358c3b59d48e50348e6684d514b9e60aef4a544101c5249b';
/** Section 6. */
const MANATEE_CONTEXT = new TextEncoder().encode('manatee-wallet/v1');
/** Section 5: layout version 1, and the role "hardening", which has no extra fields. */
const LAYOUT_VERSION = 0x01;
const ROLE_HARDENING = 0x02;

function manateeSigner(key: MlDsaKeyPair): AccountSigner {
  return {
    signer: {
      kind: 'external',
      verifier: MANATEE_VERIFIER,
      // The parameter byte (0x2C, 0x41, 0x57) is the set's number: 44, 65, 87.
      keyData: concatBytes(hash(key.publicKey), Uint8Array.of(LAYOUT_VERSION, key.set, ROLE_HARDENING)),
    },
    sign: (digest) => signDigest(key.secretKey, digest, MANATEE_CONTEXT),
  };
}

const network: Network = { server: new rpc.Server(RPC_URL), networkPassphrase: NETWORK_PASSPHRASE };
const log = new OrderedLog((line) => console.log(line));
const section = log.section('Interop: an OpenZeppelin smart account with the Manatee Wallet ML-DSA verifier');

try {
  const deployedHash = toHex(hash(await withRpcRetry(() => network.server.getContractWasmByContractId(MANATEE_VERIFIER))));
  check(deployedHash === MANATEE_VERIFIER_WASM_HASH, `the Manatee verifier's Wasm hash is ${deployedHash}, not the published one`);
  section.print(`  Manatee verifier   ${MANATEE_VERIFIER} (Wasm ${deployedHash.slice(0, 8)}…, as published)`);

  const payer = Keypair.random();
  const recipient = Keypair.random().publicKey();
  await Promise.all([payer.publicKey(), recipient].map((id) => fundAccount(network.server, id)));
  const lane = new Lane(network, payer, section);
  lane.upstream = await resolveUpstream(lane, { forceLocal: false });

  const sac = Asset.native().contractId(NETWORK_PASSPHRASE);
  const classical = ed25519Signer(lane.upstream.edVerifier, Keypair.random());
  const key = generateMlDsaKey(65);
  const manatee = manateeSigner(key);

  const account = await createAccount(lane, 'M', [classical], sac);
  const rule = await addRule(lane, 'Add a rule = [ML-DSA-65 on the Manatee verifier], signed by the ed25519 key', account, 'manatee-ml-dsa-65', [manatee], {
    rule: 0,
    signers: [classical],
  });
  section.print(`        rule ${rule} signer: External(Manatee verifier, sha256(public key) ‖ 01 41 02)`);

  const pay = transfer(sac, account, recipient, PAYMENT_STROOPS);
  const authBy = (signer: AccountSigner) => [{ account, contextRuleIds: rule, signers: [signer] }];
  await lane.refuse('a corrupted ML-DSA signature', ML_DSA_INVALID, pay, authBy(corrupting(manatee)));
  await lane.refuse('a signature under the Bellwether context string', ML_DSA_INVALID, pay, authBy({
    signer: manatee.signer,
    sign: mlDsaSigner(MANATEE_VERIFIER, key).sign,
  }));

  const before = await lane.balance(sac, recipient);
  await lane.send(`Pay ${units(PAYMENT_STROOPS)} XLM, ML-DSA key alone, through the Manatee verifier`, pay, authBy(manatee));
  const received = (await lane.balance(sac, recipient)) - before;
  check(received === PAYMENT_STROOPS, `the recipient received ${units(received)} XLM`);
  section.print(`  check recipient received ${units(received)} XLM`);
  section.finish();
} catch (e) {
  log.drain();
  console.error('FAILED:', e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
