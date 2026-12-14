import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { partsTotal, type CostData } from './costs';

const json = JSON.parse(readFileSync(new URL('../../../docs/costs.json', import.meta.url), 'utf8')) as CostData;
const md = readFileSync(new URL('../../../docs/costs.md', import.meta.url), 'utf8');
const group = (n: number) => n.toLocaleString('en-US');

describe('docs/costs.json', () => {
  it('names the run that docs/costs.md names', () => {
    expect(md).toContain(`on ${json.date} (UTC), at commit \`${json.commit}\``);
    expect(json.dirty).toBe(false);
  });

  it('holds the same rows as the docs/costs.md tables', () => {
    expect(json.rows.map((r) => r.mode)).toEqual(['ed25519', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87', 'hybrid ed25519 + ML-DSA-65']);
    for (const r of json.rows) {
      const line = md.split('\n').find((l) => l.startsWith(`${r.mode}  `) && l.includes(group(r.steady.feeCharged)));
      expect(line, r.mode).toBeDefined();
      expect(line).toContain(group(r.first.feeCharged));
      expect(md).toContain(r.steady.hash);
      expect(md).toContain(r.first.hash);
    }
  });

  it('has fee parts that add up to the fee charged', () => {
    for (const r of json.rows) expect(partsTotal(r.steady.parts), r.mode).toBe(r.steady.feeCharged);
  });
});
