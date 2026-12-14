import { describe, expect, it } from 'vitest';
import { decideResume, EXPIRY_MARGIN_SECONDS } from './resume';

describe('resuming a step after a failure', () => {
  const maxTime = 1_000_000;

  it('reuses a transaction that landed, whatever the time', () => {
    expect(decideResume('SUCCESS', maxTime - 100, maxTime)).toBe('reuse');
    expect(decideResume('SUCCESS', maxTime + 10_000, maxTime)).toBe('reuse');
  });

  it('builds a new transaction when the earlier one failed on chain', () => {
    expect(decideResume('FAILED', maxTime - 100, maxTime)).toBe('resend');
  });

  it('submits the same signed transaction again while it can still land', () => {
    expect(decideResume('NOT_FOUND', maxTime - 100, maxTime)).toBe('resubmit');
    expect(decideResume('NOT_FOUND', maxTime + EXPIRY_MARGIN_SECONDS, maxTime)).toBe('resubmit');
    expect(decideResume('NOT_FOUND', maxTime * 10, 0)).toBe('resubmit');
  });

  it('builds a new transaction once the earlier one has expired', () => {
    expect(decideResume('NOT_FOUND', maxTime + EXPIRY_MARGIN_SECONDS + 1, maxTime)).toBe('resend');
  });
});
