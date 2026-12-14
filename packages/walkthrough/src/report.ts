/** Plain-text output helpers. */

export interface Row {
  readonly step: string;
  readonly hash: string;
  readonly feeCharged: bigint;
  /** Declared instruction budget from the enforcing simulation. */
  readonly instructions: number | undefined;
}

export function formatStroops(n: bigint): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** A table with a header row, a rule, and left- or right-aligned columns. */
export function table(header: readonly string[], rows: readonly (readonly string[])[], rightAligned: readonly number[] = []): string {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const line = (cells: readonly string[]) =>
    cells
      .map((c, i) => (rightAligned.includes(i) ? c.padStart(widths[i]!) : c.padEnd(widths[i]!)))
      .join('  ')
      .trimEnd();
  return [line(header), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.map(line)].join('\n');
}

export function summaryTable(rows: readonly Row[]): string {
  return table(
    ['Step', 'Transaction hash', 'Fee (stroops)', 'Instructions'],
    rows.map((r) => [
      r.step,
      r.hash,
      formatStroops(r.feeCharged),
      r.instructions === undefined ? '-' : formatStroops(BigInt(r.instructions)),
    ]),
    [2, 3],
  );
}
