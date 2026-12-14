/**
 * Step 7: the cost of one authorized transfer out of a smart account, by
 * signing mode, measured in this run. ML-DSA-65 comes from account A,
 * ed25519 and hybrid from account B, ML-DSA-44 and -87 from a scratch
 * account C made here.
 */
import { generateMlDsaKey, mlDsaSigner, sizes, type TransactionOutcome } from '@bellwether/signer';
import { PAYMENT_STROOPS } from './config.js';
import { Lane, transfer, units } from './lane.js';
import type { Section } from './log.js';
import { formatStroops, table } from './report.js';
import { addRule, createAccount } from './story-a.js';

export interface CostRow {
  readonly mode: string;
  /** Signature data bytes carried in the authorization (all signers). */
  readonly sigDataBytes: number;
  readonly first: TransactionOutcome;
  readonly steady: TransactionOutcome;
}

export async function scratchAccountC(lane: Lane, section: Section, ctx: { verifier: string; sac: string }) {
  lane.out = section;
  const k44 = mlDsaSigner(ctx.verifier, generateMlDsaKey(44));
  const k87 = mlDsaSigner(ctx.verifier, generateMlDsaKey(87));
  const pay = (account: string) => transfer(ctx.sac, account, lane.payer.publicKey(), PAYMENT_STROOPS);
  lane.print('  scratch account C, created with an ML-DSA-44 key in rule 0, to measure ML-DSA-44 and ML-DSA-87');
  const account = await createAccount(lane, 'C', [k44], ctx.sac);
  await addRule(lane, 'Add rule 1 = [ML-DSA-87] to C, signed by the ML-DSA-44 key', account, 'ml-dsa-87', [k87], { rule: 0, signers: [k44] });
  const a44 = [{ account, contextRuleIds: 0, signers: [k44] }];
  const a87 = [{ account, contextRuleIds: 1, signers: [k87] }];
  const m44 = [
    await lane.send(`Pay ${units(PAYMENT_STROOPS)} XLM from C, ML-DSA-44 (first use)`, pay(account), a44),
    await lane.send(`Pay ${units(PAYMENT_STROOPS)} XLM from C, ML-DSA-44 (steady state)`, pay(account), a44),
  ] as const;
  const m87 = [
    await lane.send(`Pay ${units(PAYMENT_STROOPS)} XLM from C, ML-DSA-87 (first use)`, pay(account), a87),
    await lane.send(`Pay ${units(PAYMENT_STROOPS)} XLM from C, ML-DSA-87 (steady state)`, pay(account), a87),
  ] as const;
  return { m44, m87 };
}

export function costRows(p: {
  ed25519: readonly TransactionOutcome[];
  m44: readonly TransactionOutcome[];
  m65: readonly TransactionOutcome[];
  m87: readonly TransactionOutcome[];
  hybrid: readonly TransactionOutcome[];
}): CostRow[] {
  const row = (mode: string, sigDataBytes: number, o: readonly TransactionOutcome[]): CostRow => ({ mode, sigDataBytes, first: o[0]!, steady: o[1]! });
  return [
    row('ed25519', 64, p.ed25519),
    row('ML-DSA-44', sizes(44).sigData, p.m44),
    row('ML-DSA-65', sizes(65).sigData, p.m65),
    row('ML-DSA-87', sizes(87).sigData, p.m87),
    row('hybrid ed25519 + ML-DSA-65', 64 + sizes(65).sigData, p.hybrid),
  ];
}

export function costTable(rows: readonly CostRow[]): string {
  return table(
    ['Signing mode', 'Sig data (B)', 'Fee, steady (stroops)', 'Tx size (B)', 'Instructions', 'Fee, first use', 'Rent, first use'],
    rows.map((r) => [
      r.mode,
      String(r.sigDataBytes),
      formatStroops(r.steady.feeCharged),
      String(r.steady.envelopeBytes),
      r.steady.resources ? formatStroops(BigInt(r.steady.resources.instructions)) : '-',
      formatStroops(r.first.feeCharged),
      r.first.rentFeeCharged === undefined ? '-' : formatStroops(r.first.rentFeeCharged),
    ]),
    [1, 2, 3, 4, 5, 6],
  );
}

export const COST_NOTES = [
  'Each row is a 1 XLM transfer out of a smart account through the native asset contract, paid by a',
  'separate fee payer. "Steady" is the second identical transfer. Instructions are the budget declared',
  'from the enforcing simulation, not a measurement.',
  '',
  '"First use" is the first transfer under that rule. Its rent is what the network reported for that',
  'transaction. In this account code it comes from extend_ttl calls: when the account reads a',
  'rule\'s and its signers\' storage entries during authorization, it extends their time to live to',
  '30 days (stellar-accounts v0.8.0, get_persistent_entry). New entries start with a shorter TTL, so',
  'the first authorization under a rule pays for that extension. Later reads extend again only once',
  'the remaining TTL falls below 29 days. ML-DSA-44 shows no first-use rent here because its rule',
  'was already extended when that key signed the transaction that added the ML-DSA-87 rule.',
];
