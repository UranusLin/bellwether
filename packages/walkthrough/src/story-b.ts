/**
 * Account B: hybrid mode (step 4). B starts like A, with one ed25519 key, and
 * moves to a single rule that requires both the ed25519 key and an ML-DSA-65
 * key. It also provides the ed25519 and hybrid rows of the cost table.
 */
import { Keypair, xdr } from '@stellar/stellar-sdk';
import {
  compareScVal,
  ed25519Signer,
  generateMlDsaKey,
  mlDsaSigner,
  signerToScVal,
  type TransactionOutcome,
} from '@bellwether/signer';
import { OZ_ED25519_VERIFIER, PAYMENT_STROOPS } from './config.js';
import { Lane, call, check, transfer, units } from './lane.js';
import type { Section } from './log.js';
import { NOT_FOUND, UNVALIDATED, addRule, createAccount } from './story-a.js';

export interface StoryB {
  readonly account: string;
  readonly ed25519Payments: readonly TransactionOutcome[];
  readonly hybridPayments: readonly TransactionOutcome[];
  readonly rulesAtEnd: number;
}

export async function storyB(lane: Lane, section: Section, ctx: { verifier: string; sac: string }): Promise<StoryB> {
  lane.out = section;
  const { verifier, sac } = ctx;
  const classical = ed25519Signer(OZ_ED25519_VERIFIER, Keypair.random());
  const quantumSafe = mlDsaSigner(verifier, generateMlDsaKey(65));
  // B pays its own fee payer, so its payments do not mix with account A's recipient.
  const pay = (account: string) => transfer(sac, account, lane.payer.publicKey(), PAYMENT_STROOPS);

  lane.print('  Upstream semantics this relies on (OpenZeppelin stellar-accounts v0.8.0, smart_account/storage.rs):');
  lane.print('  a rule without policies is satisfied only when every one of its signers signs');
  lane.print('  (get_validated_context_by_id), and a signature from a signer outside the selected rule is');
  lane.print('  refused (do_check_auth). So a policy-free rule with two signers requires both.');

  const account = await createAccount(lane, 'B', [classical], sac);
  const edAuth = [{ account, contextRuleIds: 0, signers: [classical] }];
  const e1 = await lane.send(`Pay ${units(PAYMENT_STROOPS)} XLM from B, ed25519 key under rule 0 (first use)`, pay(account), edAuth);
  const e2 = await lane.send(`Pay ${units(PAYMENT_STROOPS)} XLM from B, ed25519 key again (steady state)`, pay(account), edAuth);

  const hybridRule = await addRule(lane, 'Add rule 1 = [ed25519, ML-DSA-65], signed by the ed25519 key under rule 0', account, 'hybrid', [classical, quantumSafe], {
    rule: 0,
    signers: [classical],
  });
  check(hybridRule === 1, `expected the hybrid rule to get id 1, got ${hybridRule}`);
  const edFirst = compareScVal(signerToScVal(classical.signer), signerToScVal(quantumSafe.signer)) < 0;
  lane.print(
    `        the signer map in each hybrid authorization holds ${edFirst ? 'the ed25519 signer, then the ML-DSA signer' : 'the ML-DSA signer, then the ed25519 signer'} (host order of their verifier addresses)`,
  );

  await lane.refuse('the ed25519 key alone under the hybrid rule', UNVALIDATED, pay(account), [{ account, contextRuleIds: 1, signers: [classical] }]);
  await lane.refuse('the ML-DSA key alone under the hybrid rule', UNVALIDATED, pay(account), [{ account, contextRuleIds: 1, signers: [quantumSafe] }]);

  // Signers are passed in the opposite of host order on purpose: the payload
  // builder must sort them.
  const both = [{ account, contextRuleIds: 1, signers: edFirst ? [quantumSafe, classical] : [classical, quantumSafe] }];
  const h1 = await lane.send(`Pay ${units(PAYMENT_STROOPS)} XLM from B, both keys under the hybrid rule (first use)`, pay(account), both);
  const h2 = await lane.send(`Pay ${units(PAYMENT_STROOPS)} XLM from B, both keys again (steady state)`, pay(account), both);

  await lane.send('Remove rule 0 (ed25519 alone), signed by both keys under the hybrid rule', call(account, 'remove_context_rule', [xdr.ScVal.scvU32(0)]), both);
  const rulesAtEnd = await lane.ruleCount(account);
  check(rulesAtEnd === 1, `account B should have one rule left, has ${rulesAtEnd}`);
  lane.print('  check account B has one rule left: the hybrid rule');
  await lane.refuse('the ed25519 key alone under its old rule 0', NOT_FOUND, pay(account), edAuth);
  section.finish();

  return { account, ed25519Payments: [e1, e2], hybridPayments: [h1, h2], rulesAtEnd };
}
