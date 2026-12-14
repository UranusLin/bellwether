/**
 * Reads docs/costs.md, the table `pnpm costs` measured on testnet. The page
 * shows those numbers as the CLI measured them; it does not measure them.
 */

export interface CostRow {
  readonly mode: string;
  readonly sigDataBytes: number;
  readonly feeSteady: number;
  readonly txBytes: number;
  readonly instructions: number;
  readonly feeFirstUse: number;
  readonly rentFirstUse: number;
}

export interface CostTable {
  /** UTC date of the run, e.g. "2026-12-14". */
  readonly date: string;
  readonly commit: string;
  readonly rows: readonly CostRow[];
}

const num = (s: string) => {
  const n = Number(s.replace(/,/g, ''));
  if (!Number.isFinite(n)) throw new Error(`not a number: ${s}`);
  return n;
};

export function parseCostsMarkdown(md: string): CostTable {
  const head = /on (\d{4}-\d{2}-\d{2}) \(UTC\), at commit `([0-9a-f]{7,40})`/.exec(md);
  if (head === null) throw new Error('docs/costs.md: date and commit not found');
  const block = /```text\n([\s\S]*?)```/.exec(md);
  if (block === null) throw new Error('docs/costs.md: table not found');
  const lines = block[1]!.split('\n').filter((l) => l.trim() !== '');
  const rows = lines.slice(2).map((line) => {
    // The mode name may contain single spaces; columns are separated by two or more.
    const cells = line.trim().split(/\s{2,}/);
    if (cells.length !== 7) throw new Error(`docs/costs.md: unexpected row "${line}"`);
    const [mode, ...n] = cells as [string, ...string[]];
    return {
      mode,
      sigDataBytes: num(n[0]!),
      feeSteady: num(n[1]!),
      txBytes: num(n[2]!),
      instructions: num(n[3]!),
      feeFirstUse: num(n[4]!),
      rentFirstUse: num(n[5]!),
    };
  });
  if (rows.length === 0) throw new Error('docs/costs.md: no rows');
  return { date: head[1]!, commit: head[2]!, rows };
}
