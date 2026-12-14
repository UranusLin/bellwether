import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCostsMarkdown } from './costs';

describe('docs/costs.md', () => {
  it('parses the committed file', () => {
    const md = readFileSync(new URL('../../../docs/costs.md', import.meta.url), 'utf8');
    const t = parseCostsMarkdown(md);
    expect(t.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(t.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(t.rows.map((r) => r.mode)).toEqual(['ed25519', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87', 'hybrid ed25519 + ML-DSA-65']);
    const ml65 = t.rows.find((r) => r.mode === 'ML-DSA-65')!;
    expect(ml65.sigDataBytes).toBe(5261);
    expect(ml65.feeSteady).toBeGreaterThan(0);
  });

  it('parses a table and rejects a file without one', () => {
    const md = [
      'Measured by `pnpm costs` on Stellar testnet on 2026-01-02 (UTC), at commit `abcdef0`.',
      '```text',
      'Signing mode  Sig data (B)  Fee, steady (stroops)  Tx size (B)  Instructions  Fee, first use  Rent, first use',
      '------------  ------------  ---------------------  -----------  ------------  --------------  ---------------',
      'hybrid a + b            10                  1,234          100     2,000,000           5,000            4,000',
      '```',
    ].join('\n');
    expect(parseCostsMarkdown(md)).toEqual({
      date: '2026-01-02',
      commit: 'abcdef0',
      rows: [{ mode: 'hybrid a + b', sigDataBytes: 10, feeSteady: 1234, txBytes: 100, instructions: 2_000_000, feeFirstUse: 5000, rentFirstUse: 4000 }],
    });
    expect(() => parseCostsMarkdown('nothing here')).toThrow();
  });
});
