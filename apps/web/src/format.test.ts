import { describe, expect, it } from 'vitest';
import { bytes, groupDigits, seconds, shorten, stroopsToXlm, xlm } from './format';

describe('formatting', () => {
  it('groups digits', () => {
    expect(groupDigits(0)).toBe('0');
    expect(groupDigits(999)).toBe('999');
    expect(groupDigits(1000)).toBe('1,000');
    expect(groupDigits(544920n)).toBe('544,920');
    expect(groupDigits(-1234567n)).toBe('-1,234,567');
  });

  it('converts stroops to XLM exactly', () => {
    expect(stroopsToXlm(23158n)).toBe('0.0023158');
    expect(stroopsToXlm(10_000_000n)).toBe('1.0000000');
    expect(stroopsToXlm(544_920n)).toBe('0.0544920');
    expect(stroopsToXlm(-1n)).toBe('-0.0000001');
    expect(xlm(50_000_000n)).toBe('5');
    expect(xlm(35_000_000n)).toBe('3.5');
  });

  it('formats bytes, ids and durations', () => {
    expect(bytes(5261)).toBe('5,261 B');
    expect(shorten('CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4')).toBe('CAAVTMCB…HKN4');
    expect(shorten('short')).toBe('short');
    expect(seconds(2140)).toBe('2.1 s');
    expect(seconds(94_200)).toBe('94 s');
  });
});
