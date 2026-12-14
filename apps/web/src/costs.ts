/**
 * The cost data `pnpm costs` writes next to docs/costs.md, in the shape the
 * page reads. Both files come from the same measured rows.
 */
export interface CostParts {
  readonly txSize: number;
  readonly cpu: number;
  readonly ledgerEntries: number;
  readonly ledgerBytes: number;
  readonly events: number;
  readonly rent: number;
  readonly inclusion: number;
}

export interface CostRow {
  readonly mode: string;
  readonly sigDataBytes: number;
  readonly steady: { readonly hash: string; readonly feeCharged: number; readonly txBytes: number; readonly instructions: number | null; readonly parts: CostParts };
  readonly first: { readonly hash: string; readonly feeCharged: number; readonly rent: number };
}

export interface CostData {
  readonly network: string;
  readonly date: string;
  readonly commit: string | null;
  readonly dirty: boolean;
  readonly rows: readonly CostRow[];
}

export function partsTotal(p: CostParts): number {
  return p.txSize + p.cpu + p.ledgerEntries + p.ledgerBytes + p.events + p.rent + p.inclusion;
}
