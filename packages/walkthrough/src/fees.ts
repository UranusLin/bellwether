/**
 * Splits what a Soroban transaction was charged into its parts, from the
 * network's fee settings and the transaction's own envelope and metadata.
 *
 * The metadata reports three totals: the non-refundable resource fee, the
 * refundable resource fee and, inside the refundable fee, the rent. The
 * non-refundable fee is a fixed function of the declared resources and the
 * network's fee settings (soroban-env-host `fees.rs`,
 * `compute_transaction_resource_fee`); this module recomputes it per
 * component and reports whether the sum equals what was charged. The
 * refundable fee minus rent is the fee for contract events and the return
 * value. The rest of the fee charged is the inclusion fee.
 *
 * The metadata also lists the TTL changes, which show what the rent paid
 * for: TTL entries created (new entries) or extended.
 */
import { hash, rpc, xdr } from '@stellar/stellar-sdk';
import { toHex, withRpcRetry } from '@bellwether/signer';

export interface FeeConfig {
  readonly feeRatePerInstructionsIncrement: bigint;
  readonly feeDiskReadLedgerEntry: bigint;
  readonly feeWriteLedgerEntry: bigint;
  readonly feeDiskRead1Kb: bigint;
  readonly feeWrite1Kb: bigint;
  readonly feeHistorical1Kb: bigint;
  readonly feeTxSize1Kb: bigint;
  readonly minTemporaryTtl: number;
}

export interface DeclaredResources {
  readonly instructions: number;
  /** Footprint entries read from disk: classic entries (accounts, trustlines). */
  readonly diskReadEntries: number;
  readonly writeEntries: number;
  readonly diskReadBytes: number;
  readonly writeBytes: number;
  /** Size of the transaction envelope. */
  readonly txBytes: number;
}

export interface NonRefundableParts {
  readonly instructions: bigint;
  readonly readEntries: bigint;
  readonly writeEntries: bigint;
  readonly readBytes: bigint;
  readonly writeBytes: bigint;
  /** Historical (archive) fee for the transaction and its result. */
  readonly historical: bigint;
  /** Bandwidth fee for the transaction's size. */
  readonly bandwidth: bigint;
}

/** Fixed size the host adds to a transaction for its result, in the historical fee. */
export const TX_BASE_RESULT_SIZE = 300n;

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** The non-refundable resource fee, by component. */
export function nonRefundableParts(cfg: FeeConfig, r: DeclaredResources): NonRefundableParts {
  return {
    instructions: ceilDiv(BigInt(r.instructions) * cfg.feeRatePerInstructionsIncrement, 10_000n),
    readEntries: BigInt(r.diskReadEntries) * cfg.feeDiskReadLedgerEntry,
    writeEntries: BigInt(r.writeEntries) * cfg.feeWriteLedgerEntry,
    readBytes: ceilDiv(BigInt(r.diskReadBytes) * cfg.feeDiskRead1Kb, 1024n),
    writeBytes: ceilDiv(BigInt(r.writeBytes) * cfg.feeWrite1Kb, 1024n),
    historical: ceilDiv((BigInt(r.txBytes) + TX_BASE_RESULT_SIZE) * cfg.feeHistorical1Kb, 1024n),
    bandwidth: ceilDiv(BigInt(r.txBytes) * cfg.feeTxSize1Kb, 1024n),
  };
}

export function sumParts(p: NonRefundableParts): bigint {
  return p.instructions + p.readEntries + p.writeEntries + p.readBytes + p.writeBytes + p.historical + p.bandwidth;
}

export interface TtlChange {
  /** `created` for a new entry's TTL, `extended` for an existing one. */
  readonly kind: 'created' | 'extended';
  /** What the entry is, e.g. `temporary nonce` or `persistent ContextRuleData(1)`. */
  readonly entry: string;
  /** The entry's new live-until ledger, counted from the transaction's ledger. */
  readonly liveForLedgers: number;
}

export interface FeeBreakdown {
  readonly hash: string;
  readonly feeCharged: bigint;
  readonly inclusion: bigint;
  readonly parts: NonRefundableParts;
  readonly nonRefundableCharged: bigint;
  /** True when the recomputed parts add up to the non-refundable fee charged. */
  readonly partsMatch: boolean;
  readonly rent: bigint;
  /** Refundable fee minus rent: contract events and the return value. */
  readonly eventsAndReturn: bigint;
  readonly resources: DeclaredResources;
  readonly ttl: readonly TtlChange[];
}

export async function fetchFeeConfig(server: rpc.Server): Promise<FeeConfig> {
  const id = xdr.ConfigSettingId;
  const ids = [
    id.configSettingContractComputeV0,
    id.configSettingContractLedgerCostV0,
    id.configSettingContractLedgerCostExtV0,
    id.configSettingContractHistoricalDataV0,
    id.configSettingContractBandwidthV0,
    id.configSettingStateArchival,
  ];
  const keys = ids.map((configSettingId) => xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId })));
  const res = await withRpcRetry(() => server.getLedgerEntries(...keys));
  // The setting entries are a union; each is read by its own field below.
  const byType = new Map<string, any>(res.entries.map((e) => [(e.val.value as { type: string }).type, e.val.value]));
  const get = (type: string) => {
    const v = byType.get(type);
    if (v === undefined) throw new Error(`the RPC did not return the ${type} fee setting`);
    return v;
  };
  const compute = get('configSettingContractComputeV0').contractCompute;
  const ledger = get('configSettingContractLedgerCostV0').contractLedgerCost;
  const ledgerExt = get('configSettingContractLedgerCostExtV0').contractLedgerCostExt;
  const historical = get('configSettingContractHistoricalDataV0').contractHistoricalData;
  const bandwidth = get('configSettingContractBandwidthV0').contractBandwidth;
  const archival = get('configSettingStateArchival').stateArchivalSettings;
  return {
    feeRatePerInstructionsIncrement: BigInt(compute.feeRatePerInstructionsIncrement),
    feeDiskReadLedgerEntry: BigInt(ledger.feeDiskReadLedgerEntry),
    feeWriteLedgerEntry: BigInt(ledger.feeWriteLedgerEntry),
    feeDiskRead1Kb: BigInt(ledger.feeDiskRead1Kb),
    feeWrite1Kb: BigInt(ledgerExt.feeWrite1Kb),
    feeHistorical1Kb: BigInt(historical.feeHistorical1Kb),
    feeTxSize1Kb: BigInt(bandwidth.feeTxSize1Kb),
    minTemporaryTtl: Number(archival.minTemporaryTtl),
  };
}

/** Fetches a confirmed transaction and splits its fee. */
export async function feeBreakdown(server: rpc.Server, cfg: FeeConfig, hashHex: string): Promise<FeeBreakdown> {
  const got = await withRpcRetry(() => server.getTransaction(hashHex));
  if (got.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`transaction ${hashHex} is ${got.status}`);
  const env = got.envelopeXdr;
  if (env.type !== 'envelopeTypeTx') throw new Error(`transaction ${hashHex}: unexpected envelope ${env.type}`);
  const ext = env.value.tx.ext;
  if (ext.type !== 'sorobanData') throw new Error(`transaction ${hashHex} is not a Soroban transaction`);
  const data = ext.sorobanData;
  const fp = data.resources.footprint;
  const footprint = [...fp.readOnly, ...fp.readWrite];
  const resources: DeclaredResources = {
    instructions: data.resources.instructions,
    diskReadEntries: footprint.filter((k) => k.type !== 'contractData' && k.type !== 'contractCode').length,
    writeEntries: fp.readWrite.length,
    diskReadBytes: data.resources.diskReadBytes,
    writeBytes: data.resources.writeBytes,
    txBytes: env.toXDR().length,
  };
  const meta = got.resultMetaXdr;
  if (meta.type !== 'v4' && meta.type !== 'v3') throw new Error(`transaction ${hashHex}: unexpected metadata ${meta.type}`);
  const soroban = meta.value.sorobanMeta;
  if (soroban?.ext.type !== 'v1') throw new Error(`transaction ${hashHex}: the metadata has no fee breakdown`);
  const charged = soroban.ext.v1;
  const parts = nonRefundableParts(cfg, resources);
  const feeCharged = BigInt(got.resultXdr.feeCharged);
  const nonRefundableCharged = BigInt(charged.totalNonRefundableResourceFeeCharged);
  const refundable = BigInt(charged.totalRefundableResourceFeeCharged);
  const rent = BigInt(charged.rentFeeCharged);

  // TTL entries are keyed by the SHA-256 of the entry's ledger key; match them to the footprint.
  const byKeyHash = new Map(footprint.map((k) => [toHex(hash(k.toXDR())), k]));
  const ttl: TtlChange[] = [];
  const operations = meta.value.operations;
  for (const op of operations) {
    for (const change of op.changes) {
      if (change.type !== 'ledgerEntryCreated' && change.type !== 'ledgerEntryUpdated') continue;
      const entry = change.value as xdr.LedgerEntry;
      if (entry.data.type !== 'ttl') continue;
      const t = entry.data.value;
      const key = byKeyHash.get(toHex((t.keyHash as unknown as { value: Uint8Array }).value));
      ttl.push({
        kind: change.type === 'ledgerEntryCreated' ? 'created' : 'extended',
        entry: key === undefined ? 'an entry outside the footprint' : describeKey(key),
        liveForLedgers: t.liveUntilLedgerSeq - got.ledger,
      });
    }
  }
  return {
    hash: hashHex,
    feeCharged,
    inclusion: feeCharged - nonRefundableCharged - refundable,
    parts,
    nonRefundableCharged,
    partsMatch: sumParts(parts) === nonRefundableCharged,
    rent,
    eventsAndReturn: refundable - rent,
    resources,
    ttl,
  };
}

/** A short name for a ledger key, e.g. `persistent ContextRuleData(1)` or `temporary nonce`. */
export function describeKey(key: xdr.LedgerKey): string {
  if (key.type !== 'contractData') return key.type;
  const d = key.value;
  const durability = d.durability.name;
  const k = d.key;
  if (k.type === 'scvLedgerKeyNonce') return `${durability} nonce`;
  if (k.type === 'scvLedgerKeyContractInstance') return `${durability} contract instance`;
  if (k.type === 'scvVec' && k.value !== null && k.value !== undefined) {
    const [head, ...rest] = k.value as xdr.ScVal[];
    const name = head?.type === 'scvSymbol' ? String(head.value) : head?.type ?? '?';
    const args = rest.map((v) => (v.type === 'scvU32' ? String(v.value) : v.type.replace(/^scv/, '')));
    return `${durability} ${name}${args.length > 0 ? `(${args.join(', ')})` : ''}`;
  }
  return `${durability} ${k.type.replace(/^scv/, '')}`;
}
