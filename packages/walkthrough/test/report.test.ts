import { describe, expect, it } from 'vitest';
import { formatStroops, summaryTable, table } from '../src/report.js';

describe('report formatting', () => {
  it('groups stroops in thousands', () => {
    expect(formatStroops(0n)).toBe('0');
    expect(formatStroops(999n)).toBe('999');
    expect(formatStroops(23159n)).toBe('23,159');
    expect(formatStroops(1234567890n)).toBe('1,234,567,890');
  });

  it('aligns columns', () => {
    expect(table(['a', 'n'], [['long', '1'], ['x', '100']], [1])).toBe(['a       n', '----  ---', 'long    1', 'x     100'].join('\n'));
  });

  it('prints one row per transaction with fee and instructions', () => {
    const out = summaryTable([
      { step: '3. Pay', hash: 'ab'.repeat(32), feeCharged: 23159n, instructions: 4759725 },
      { step: 'Setup', hash: 'cd'.repeat(32), feeCharged: 1n, instructions: undefined },
    ]);
    const lines = out.split('\n');
    expect(lines[0]).toMatch(/^Step\s+Transaction hash\s+Fee \(stroops\)\s+Instructions$/);
    expect(lines[2]).toContain('ab'.repeat(32));
    expect(lines[2]).toMatch(/23,159\s+4,759,725$/);
    expect(lines[3]).toMatch(/\s1\s+-$/);
  });
});
