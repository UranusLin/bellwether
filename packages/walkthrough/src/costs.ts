/**
 * Step 7: the cost of one authorized transfer out of a smart account, by
 * signing mode, measured in this run. ML-DSA-65 comes from account A,
 * ed25519 and hybrid from account B, ML-DSA-44 and -87 from a scratch
 * account C made here. Rows from step 8 (account M) follow when it ran.
 */
import { PARAMETER_SETS, generateMlDsaKey, mlDsaSigner, sizes, type ParameterSet, type TransactionOutcome } from '@bellwether/signer';
import type { rpc } from '@stellar/stellar-sdk';
import { feeBreakdown, fetchFeeConfig, type FeeBreakdown, type FeeConfig } from './fees.js';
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
  /** The fee of each transfer split into its parts, read back from the network. */
  readonly firstFees: FeeBreakdown;
  readonly steadyFees: FeeBreakdown;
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

function rowBuilder(server: rpc.Server, cfg: FeeConfig) {
  return async (mode: string, sigDataBytes: number, o: readonly TransactionOutcome[]): Promise<CostRow> => ({
    mode,
    sigDataBytes,
    first: o[0]!,
    steady: o[1]!,
    firstFees: await feeBreakdown(server, cfg, o[0]!.hash),
    steadyFees: await feeBreakdown(server, cfg, o[1]!.hash),
  });
}

/** Step 8's transfers, checked by Manatee Wallet's verifier instead of ours. */
export async function manateeCostRows(
  server: rpc.Server,
  payments: Readonly<Record<ParameterSet, readonly TransactionOutcome[]>>,
): Promise<CostRow[]> {
  const row = rowBuilder(server, await fetchFeeConfig(server));
  return Promise.all(PARAMETER_SETS.map((set) => row(`ML-DSA-${set}, Manatee Wallet's verifier`, sizes(set).sigData, payments[set])));
}

export async function costRows(
  server: rpc.Server,
  p: {
    ed25519: readonly TransactionOutcome[];
    m44: readonly TransactionOutcome[];
    m65: readonly TransactionOutcome[];
    m87: readonly TransactionOutcome[];
    hybrid: readonly TransactionOutcome[];
  },
): Promise<CostRow[]> {
  const row = rowBuilder(server, await fetchFeeConfig(server));
  return [
    await row('ed25519', 64, p.ed25519),
    await row('ML-DSA-44', sizes(44).sigData, p.m44),
    await row('ML-DSA-65', sizes(65).sigData, p.m65),
    await row('ML-DSA-87', sizes(87).sigData, p.m87),
    await row('hybrid ed25519 + ML-DSA-65', 64 + sizes(65).sigData, p.hybrid),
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

/** The steady-state fee of each signing mode, split into its parts. */
export function breakdownTable(rows: readonly CostRow[]): string {
  return table(
    ['Signing mode', 'Tx size', 'CPU', 'Ledger entries', 'Ledger bytes', 'Events', 'Rent', 'Inclusion', 'Total'],
    rows.map((r) => {
      const f = r.steadyFees;
      const p = f.parts;
      return [
        r.mode,
        formatStroops(p.historical + p.bandwidth),
        formatStroops(p.instructions),
        formatStroops(p.readEntries + p.writeEntries),
        formatStroops(p.readBytes + p.writeBytes),
        formatStroops(f.eventsAndReturn),
        formatStroops(f.rent),
        formatStroops(f.inclusion),
        formatStroops(f.feeCharged),
      ];
    }),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
}

const describeTtl = (f: FeeBreakdown) =>
  f.ttl.map((t) => `${t.kind} ${t.entry}, live until +${formatStroops(BigInt(t.liveForLedgers))}`).join('; ');

/** Notes printed under the tables, from what this run measured. */
export function costNotes(rows: readonly CostRow[]): string[] {
  const all = rows.flatMap((r) => [r.steadyFees, r.firstFees]);
  const mismatched = all.filter((f) => !f.partsMatch);
  const steadyRents = [...new Set(rows.map((r) => formatStroops(r.steadyFees.rent)))];
  const steadyTtlOnlyNonce = rows.every((r) => r.steadyFees.ttl.length === 1 && r.steadyFees.ttl[0]!.entry === 'temporary nonce' && r.steadyFees.ttl[0]!.kind === 'created');
  const nonceOffsets = [...new Set(all.flatMap((f) => f.ttl.filter((t) => t.entry === 'temporary nonce').map((t) => t.liveForLedgers)))];
  const lines = [
    'Each row is a 1 XLM transfer out of a smart account through the native asset contract, paid by a',
    'separate fee payer. "Steady" is the second identical transfer. Instructions are the budget declared',
    'from the enforcing simulation, not a measurement.',
    '',
    'Fee parts, in stroops. The non-refundable resource fee is recomputed from testnet\'s fee settings',
    'and the declared resources of each transaction (soroban-env-host fees.rs):',
    '- "Tx size": the historical and bandwidth fees, both proportional to the envelope size.',
    '- "CPU": the declared instructions. "Ledger entries" and "Ledger bytes": entries and bytes read',
    '  from disk and written.',
    '- "Events": the refundable fee minus rent (contract events and the return value).',
    '- "Rent": as the network reported it. "Inclusion": the rest of the fee charged.',
    mismatched.length === 0
      ? `For all ${all.length} transfers in this run, the recomputed parts add up exactly to the non-refundable fee charged.`
      : `For ${mismatched.length} of ${all.length} transfers the recomputed parts do not add up to the fee charged: ${mismatched
          .map((f) => `${f.hash.slice(0, 8)}… off by ${formatStroops(f.nonRefundableCharged - (f.parts.instructions + f.parts.readEntries + f.parts.writeEntries + f.parts.readBytes + f.parts.writeBytes + f.parts.historical + f.parts.bandwidth))}`)
          .join(', ')}.`,
    '',
    `Rent in the steady state (${steadyRents.join(' or ')} stroops). ${
      steadyTtlOnlyNonce
        ? 'In every steady transfer the metadata shows one TTL change:'
        : 'The steady transfers include other TTL changes; one is'
    }`,
    'a new temporary nonce entry, which the network writes for each address authorization to stop it being',
    `replayed. It is live until ${nonceOffsets.map((n) => `+${n}`).join(' or ')} ledgers after the transaction's ledger: ${nonceOffsets
      .map((n) => n + 1)
      .join(' or ')} ledgers`,
    "in all, testnet's minimum TTL for temporary entries (about an hour). No other entry's TTL changes.",
    '',
    'Rent on first use. The metadata lists these TTL changes ("+N": ledgers after the transaction\'s):',
    ...rows.map((r) => `- ${r.mode}: ${describeTtl(r.firstFees)}`),
    'Extending entries an account read during authorization to 518,400 ledgers (30 days) is consistent',
    'with the TTL extension in get_persistent_entry (OpenZeppelin stellar-accounts v0.8.0,',
    'packages/accounts/src/smart_account/storage.rs), which extends an entry to 30 days when its TTL is',
    'below 29 days. The metadata gives the rent total, not the rent per entry.',
  ];
  return lines;
}

/** Prints both tables and the notes under them. */
export function printCosts(section: Section, rows: readonly CostRow[]): void {
  section.print('');
  for (const line of costTable(rows).split('\n')) section.print(`  ${line}`);
  section.print('');
  section.print('  Steady-state fee by part (stroops):');
  for (const line of breakdownTable(rows).split('\n')) section.print(`  ${line}`);
  section.print('');
  for (const line of costNotes(rows)) section.print(`  ${line}`);
}
