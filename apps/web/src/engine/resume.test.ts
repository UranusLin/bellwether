import { describe, expect, it } from 'vitest';
import { decideResume, EXPIRY_MARGIN_SECONDS } from './resume';

describe('resuming a step after a failure', () => {
  const maxTime = 1_000_000;

  it('reuses a transaction that landed, whatever the time', () => {
    expect(decideResume('SUCCESS', maxTime - 100, maxTime)).toBe('reuse');
    expect(decideResume('SUCCESS', maxTime + 10_000, maxTime)).toBe('reuse');
  });

  it('sends again when the earlier transaction failed on chain', () => {
    expect(decideResume('FAILED', maxTime - 100, maxTime)).toBe('resend');
  });

  it('waits for a missing transaction until it can no longer land', () => {
    expect(decideResume('NOT_FOUND', maxTime - 100, maxTime)).toBe('wait');
    expect(decideResume('NOT_FOUND', maxTime + EXPIRY_MARGIN_SECONDS, maxTime)).toBe('wait');
    expect(decideResume('NOT_FOUND', maxTime + EXPIRY_MARGIN_SECONDS + 1, maxTime)).toBe('resend');
  });

  it('never gives up on a transaction without an upper time bound', () => {
    expect(decideResume('NOT_FOUND', maxTime * 10, 0)).toBe('wait');
  });
});
