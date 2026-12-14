import { describe, expect, it } from 'vitest';
import { nonRefundableParts, sumParts, type FeeConfig } from '../src/fees.js';

// Stellar testnet's fee settings on 2026-12-15.
const CFG: FeeConfig = {
  feeRatePerInstructionsIncrement: 3n,
  feeDiskReadLedgerEntry: 781n,
  feeWriteLedgerEntry: 1250n,
  feeDiskRead1Kb: 223n,
  feeWrite1Kb: 437n,
  feeHistorical1Kb: 2029n,
  feeTxSize1Kb: 203n,
  minTemporaryTtl: 720,
};

describe('non-refundable resource fee', () => {
  it('reproduces what testnet charged an ML-DSA-65 transfer', () => {
    // Transaction f103d882…: an ML-DSA-65 authorized transfer, charged 21,258 stroops non-refundable.
    const parts = nonRefundableParts(CFG, {
      instructions: 4_760_429,
      diskReadEntries: 1,
      writeEntries: 3,
      diskReadBytes: 144,
      writeBytes: 440,
      txBytes: 6644,
    });
    expect(parts).toEqual({
      instructions: 1429n,
      readEntries: 781n,
      writeEntries: 3750n,
      readBytes: 32n,
      writeBytes: 188n,
      historical: 13760n,
      bandwidth: 1318n,
    });
    expect(sumParts(parts)).toBe(21_258n);
  });

  it('rounds each rate-based part up', () => {
    const parts = nonRefundableParts(CFG, { instructions: 1, diskReadEntries: 0, writeEntries: 0, diskReadBytes: 1, writeBytes: 1, txBytes: 1 });
    expect(parts.instructions).toBe(1n);
    expect(parts.readBytes).toBe(1n);
    expect(parts.writeBytes).toBe(1n);
    expect(parts.bandwidth).toBe(1n);
    expect(parts.historical).toBe(597n); // ceil(301 * 2029 / 1024) = ceil(596.4)
  });
});
