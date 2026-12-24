/**
 * Account A: the full migration. Steps 1, 2, 3 and 5, and the ML-DSA side of
 * the issuer scenario (step 6).
 */
import { Address, Keypair, Operation, scValToNative, xdr } from '@stellar/stellar-sdk';
import {
  addContextRuleArgs,
  authDigest,
  authDigestPreimage,
  bytesEqual,
  defaultContextType,
  ed25519Signer,
  generateMlDsaKey,
  mlDsaSigner,
  signersToScVal,
  toHex,
  type AccountSigner,
  type TransactionOutcome,
} from '@bellwether/signer';
import { FUNDING_STROOPS, PAYMENT_STROOPS } from './config.js';
import { Lane, addr, call, check, i128, randomSalt, transfer, units } from './lane.js';
import type { PreparedAsset } from './issuer.js';
import type { Section } from './log.js';

export const NOT_FOUND = 'Error(Contract, #3000)';
export const UNVALIDATED = 'Error(Contract, #3002)';
export const ML_DSA_INVALID = 'Error(Crypto, InvalidInput)';

/** Deploys an OpenZeppelin v0.8.0 account whose first rule (id 0) holds `signers`, and funds it. */
export async function createAccount(lane: Lane, label: string, signers: readonly AccountSigner[], sac: string, funding = FUNDING_STROOPS): Promise<string> {
  const created = await lane.send(
    `Create account ${label}`,
    Operation.createCustomContract({
      address: Address.fromString(lane.payer.publicKey()),
      wasmHash: fromHex(lane.upstream.accountWasmHash),
      salt: randomSalt(),
      constructorArgs: [signersToScVal(signers.map((s) => s.signer)), xdr.ScVal.scvMap([])],
    }),
  );
  const account = Address.fromScVal(created.returnValue!).toString();
  lane.print(`        account ${label} = ${account}`);
  await lane.send(`Fund account ${label} with ${units(funding)} XLM`, transfer(sac, lane.payer.publicKey(), account, funding));
  return account;
}

export async function addRule(lane: Lane, step: string, account: string, name: string, signers: readonly AccountSigner[], by: { rule: number; signers: readonly AccountSigner[] }) {
  const out = await lane.send(
    step,
    call(account, 'add_context_rule', addContextRuleArgs({ contextType: defaultContextType(), name, signers: signers.map((s) => s.signer) })),
    [{ account, contextRuleIds: by.rule, signers: by.signers }],
  );
  return Number((scValToNative(out.returnValue!) as { id: number }).id);
}

export interface StoryA {
  readonly account: string;
  readonly classicalRuleId: number;
  readonly mlDsaRuleId: number;
  readonly mlDsaPayments: readonly TransactionOutcome[];
  readonly accountBalanceBefore: bigint;
  readonly accountBalanceAfter: bigint;
  readonly recipientReceived: bigint;
  readonly rulesAfterRetire?: number;
  readonly issuer?: IssuerOutcome;
}

export interface IssuerOutcome {
  readonly holderBalances: readonly { readonly after: string; readonly balance: bigint; readonly authorized: boolean }[];
}

export interface Sections {
  readonly s1: Section;
  readonly s2: Section;
  readonly s3: Section;
  readonly s5?: Section;
  readonly s6?: Section;
}

export async function storyA(
  lane: Lane,
  sections: Sections,
  ctx: {
    verifier: string;
    sac: string;
    recipient: string;
    onAccount?: (account: string) => void;
    issuer?: () => Promise<PreparedAsset>;
  },
): Promise<StoryA> {
  const { verifier, sac, recipient } = ctx;
  const classicalKey = Keypair.random();
  const classical = ed25519Signer(lane.upstream.edVerifier, classicalKey);
  const quantumSafe = mlDsaSigner(verifier, generateMlDsaKey(65));
  const pay = (account: string) => transfer(sac, account, recipient, PAYMENT_STROOPS);

  // ---------------------------------------------------------------- step 1
  lane.out = sections.s1;
  const account = await createAccount(lane, 'A', [classical], sac);
  ctx.onAccount?.(account);
  lane.print(`        rule 0 signer: External(OpenZeppelin ed25519 verifier, ${toHex(classicalKey.rawPublicKey())})`);
  const rule0 = await lane.ruleSummary(account, 0);
  check(rule0.signers === 1 && rule0.policies === 0, `rule 0 should hold one signer and no policies, got ${JSON.stringify(rule0)}`);
  lane.print(`  check rule 0 "${rule0.name}": one signer (ed25519), no policies`);
  const payload = crypto.getRandomValues(new Uint8Array(32));
  const onChain = await lane.read(account, 'auth_digest', [authDigestPreimage(account, payload, [0])]);
  check(bytesEqual(scValToNative(onChain) as Uint8Array, authDigest(account, payload, [0])), 'local and on-chain auth digests differ');
  lane.print('  check the local auth digest equals the account’s own auth_digest for a random payload');
  await lane.refuse('the ML-DSA key cannot pay before its rule exists', NOT_FOUND, pay(account), [
    { account, contextRuleIds: 1, signers: [quantumSafe] },
  ]);
  sections.s1.finish();

  // ---------------------------------------------------------------- step 2
  lane.out = sections.s2;
  const mlDsaRuleId = await addRule(lane, 'Add rule 1 = [ML-DSA-65], signed by the ed25519 key under rule 0', account, 'ml-dsa-65', [quantumSafe], {
    rule: 0,
    signers: [classical],
  });
  check(mlDsaRuleId === 1, `expected the new rule to get id 1, got ${mlDsaRuleId}`);
  lane.print(`        rule 1 signer: External(Bellwether verifier ${verifier.slice(0, 8)}…, 65 ‖ sha256(public key)), no policies`);
  await lane.refuse('the ML-DSA key cannot use the ed25519 rule 0', UNVALIDATED, pay(account), [
    { account, contextRuleIds: 0, signers: [quantumSafe] },
  ]);
  sections.s2.finish();

  // ---------------------------------------------------------------- step 3
  lane.out = sections.s3;
  const accountBalanceBefore = await lane.balance(sac, account);
  const recipientBefore = await lane.balance(sac, recipient);
  await lane.refuse('a corrupted ML-DSA signature', ML_DSA_INVALID, pay(account), [
    { account, contextRuleIds: 1, signers: [corrupting(quantumSafe)] },
  ]);
  const mlAuth = [{ account, contextRuleIds: 1, signers: [quantumSafe] }];
  const p1 = await lane.send(`Pay ${units(PAYMENT_STROOPS)} XLM from A, ML-DSA key alone (first use)`, pay(account), mlAuth);
  const p2 = await lane.send(`Pay ${units(PAYMENT_STROOPS)} XLM from A again (steady state)`, pay(account), mlAuth);
  const accountBalanceAfter = await lane.balance(sac, account);
  const recipientReceived = (await lane.balance(sac, recipient)) - recipientBefore;
  check(accountBalanceBefore - accountBalanceAfter === 2n * PAYMENT_STROOPS, 'account A did not pay out the two payments');
  check(recipientReceived === 2n * PAYMENT_STROOPS, 'the recipient did not receive the two payments');
  lane.print(`  check account A ${units(accountBalanceBefore)} → ${units(accountBalanceAfter)} XLM; recipient received ${units(recipientReceived)} XLM`);
  sections.s3.finish();

  const base = { account, classicalRuleId: 0, mlDsaRuleId, mlDsaPayments: [p1, p2], accountBalanceBefore, accountBalanceAfter, recipientReceived };
  if (sections.s5 === undefined || sections.s6 === undefined || ctx.issuer === undefined) return base;

  // ---------------------------------------------------------------- step 5
  lane.out = sections.s5;
  await lane.send('Remove rule 0 (ed25519), signed by the ML-DSA key under rule 1', call(account, 'remove_context_rule', [xdr.ScVal.scvU32(0)]), mlAuth);
  const rulesAfterRetire = await lane.ruleCount(account);
  check(rulesAfterRetire === 1, `account A should have one rule left, has ${rulesAfterRetire}`);
  lane.print('  check account A has one rule left: rule 1, the ML-DSA-65 key');
  lane.print('  rotation took two transactions: step 2 added the ML-DSA rule, this one removed the ed25519 rule');
  await lane.refuse('the ed25519 key under its old rule 0', NOT_FOUND, pay(account), [{ account, contextRuleIds: 0, signers: [classical] }]);
  await lane.refuse('the ed25519 key under rule 1', UNVALIDATED, pay(account), [{ account, contextRuleIds: 1, signers: [classical] }]);
  await lane.send(`Pay ${units(PAYMENT_STROOPS)} XLM from A, ML-DSA key alone, after the retirement`, pay(account), mlAuth);
  sections.s5.finish();

  // ---------------------------------------------------------------- step 6
  const issued = await ctx.issuer();
  lane.out = sections.s6;
  const { sac: token, code, holder, issuerKey, asset } = issued;
  const holderBalances: { after: string; balance: bigint; authorized: boolean }[] = [];
  const show = async (after: string) => {
    const balance = await lane.balance(token, holder);
    const authorized = scValToNative(await lane.read(token, 'authorized', [addr(holder)])) as boolean;
    holderBalances.push({ after, balance, authorized });
    lane.print(`        holder: ${units(balance)} ${code}, ${authorized ? 'authorized' : 'frozen (not authorized)'}`);
  };
  lane.print('  account A has one rule left (step 5): rule 1, the ML-DSA-65 key');
  await lane.send('set_admin(account A), signed by the issuer as current admin', call(token, 'set_admin', [addr(account)]), [], issuerKey);
  const admin = String(scValToNative(await lane.read(token, 'admin', [])));
  check(admin === account, `the asset admin is ${admin}, not account A`);
  lane.print('  check the asset contract’s admin is now account A');
  lane.print('  before locking the issuer, prove that account A can act as admin with the ML-DSA key alone:');
  await lane.send('set_authorized(holder, true), a harmless admin call, authorized by the ML-DSA key alone', call(token, 'set_authorized', [addr(holder), xdr.ScVal.scvBool(true)]), mlAuth);
  lane.print('  The issuer key is classical and still controls the classic side of the asset: it could issue');
  lane.print('  with a classic payment, change trustline flags or claw back outside the contract. Lock it.');
  lane.print('  The lock cannot be undone. This is a testnet demonstration that throws its keys away: do not');
  lane.print('  copy it to mainnet as is. There, test the admin path first and keep a way to recover the');
  lane.print('  admin account (see README, Limits) before locking an issuer.');
  await lane.sendClassic('Issuer sets its master key weight to 0 (no other signers)', issuerKey, [Operation.setOptions({ masterWeight: 0 })]);
  await lane.refuseClassic(`the locked issuer key tries to issue 1 ${code} with a classic payment`, 'txBadAuth', issuerKey, [
    Operation.payment({ destination: holder, asset, amount: '1' }),
  ]);
  lane.print('  account A now administers the asset; each call below is authorized by the ML-DSA key alone (rule 1)');
  await lane.send(`mint 1000 ${code} to the holder`, call(token, 'mint', [addr(holder), i128(1000_0000000n)]), mlAuth);
  await show('mint');
  await lane.send('set_authorized(holder, false): freeze', call(token, 'set_authorized', [addr(holder), xdr.ScVal.scvBool(false)]), mlAuth);
  await show('freeze');
  await lane.send('set_authorized(holder, true): unfreeze', call(token, 'set_authorized', [addr(holder), xdr.ScVal.scvBool(true)]), mlAuth);
  await show('unfreeze');
  await lane.send(`clawback 250 ${code} from the holder`, call(token, 'clawback', [addr(holder), i128(250_0000000n)]), mlAuth);
  await show('clawback');
  const expected = [
    [1000_0000000n, true],
    [1000_0000000n, false],
    [1000_0000000n, true],
    [750_0000000n, true],
  ] as const;
  check(
    holderBalances.every((h, i) => h.balance === expected[i]![0] && h.authorized === expected[i]![1]),
    `unexpected holder states ${JSON.stringify(holderBalances, (_, v) => (typeof v === 'bigint' ? v.toString() : v))}`,
  );
  sections.s6.finish();

  return { ...base, rulesAfterRetire, issuer: { holderBalances } };
}

/**
 * A signer whose signature data has one byte flipped inside the ML-DSA
 * signature (1000 bytes from the end: past the public key for every
 * parameter set), so the public key still matches the stored hash and the
 * failure comes from the ML-DSA check itself.
 */
export function corrupting(signer: AccountSigner): AccountSigner {
  return {
    signer: signer.signer,
    sign: async (digest) => {
      const sig = Uint8Array.from(await signer.sign(digest));
      sig[sig.length - 1000]! ^= 0x01;
      return sig;
    },
  };
}

export function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16));
}
