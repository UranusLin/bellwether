import { describe, expect, it } from 'vitest';
import { KEY_DATA_LENGTH, sizes } from '@bellwether/signer';
import { SENT, STORED } from './bars';
import { ratio, scaleBars, ticks, total } from './scale';
import { ML_DSA_65_SIG_DATA, SIZES } from './sizes';

describe('byte scale', () => {
  it('makes lengths proportional to bytes on one shared scale', () => {
    const bars = scaleBars([
      { id: 'a', label: 'a', segments: [{ label: 'x', bytes: 64 }] },
      { id: 'b', label: 'b', segments: [{ label: 'pk', bytes: 1952 }, { label: 'sig', bytes: 3309 }] },
    ]);
    expect(bars[1]!.width).toBe(100);
    expect(bars[0]!.width).toBeCloseTo((64 / 5261) * 100, 10);
    expect(bars[1]!.scaled[1]!.start).toBeCloseTo((1952 / 5261) * 100, 10);
    expect(bars[1]!.scaled[0]!.width + bars[1]!.scaled[1]!.width).toBeCloseTo(100, 10);
    expect(bars[0]!.width / bars[1]!.width).toBeCloseTo(64 / 5261, 10);
  });

  it('accepts an explicit maximum and rejects bad input', () => {
    expect(scaleBars([{ id: 'a', label: 'a', segments: [{ label: 'x', bytes: 50 }] }], 200)[0]!.width).toBe(25);
    expect(() => scaleBars([{ id: 'a', label: 'a', segments: [{ label: 'x', bytes: -1 }] }], 10)).toThrow();
    expect(() => scaleBars([{ id: 'a', label: 'a', segments: [{ label: 'x', bytes: 1.5 }] }], 10)).toThrow();
    expect(() => scaleBars([], 0)).toThrow();
  });

  it('places ruler ticks', () => {
    expect(ticks(5261, 1000).map((t) => t.bytes)).toEqual([0, 1000, 2000, 3000, 4000, 5000]);
    expect(ticks(2000, 1000).map((t) => t.at)).toEqual([0, 50, 100]);
  });

  it('rounds ratios', () => {
    expect(ratio(3309, 64)).toBe(52);
  });
});

describe('sizes shown on the page', () => {
  it('match the signer package', () => {
    const s = sizes(65);
    expect(SIZES.mlDsa65PublicKey).toBe(s.publicKey);
    expect(SIZES.mlDsa65Signature).toBe(s.signature);
    expect(ML_DSA_65_SIG_DATA).toBe(s.sigData);
    expect(SIZES.mlDsaKeyData).toBe(KEY_DATA_LENGTH);
  });

  it('draw the figure from those sizes', () => {
    expect(STORED.map(total)).toEqual([32, 33, 1952]);
    expect(SENT.map(total)).toEqual([64, 5261]);
    expect(SIZES.mlDsa65PublicKey).toBeGreaterThan(SIZES.accountKeyDataCap);
    expect(SIZES.mlDsaKeyData).toBeLessThanOrEqual(SIZES.accountKeyDataCap);
  });
});
