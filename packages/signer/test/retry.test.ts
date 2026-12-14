import { describe, expect, it } from 'vitest';
import { withRetry } from '../src/index.js';

function recorder() {
  const waits: number[] = [];
  return { waits, sleep: async (ms: number) => void waits.push(ms) };
}

describe('withRetry', () => {
  it('returns the first success', async () => {
    const r = recorder();
    let calls = 0;
    const value = await withRetry(async () => ++calls, { attempts: 3, initialDelayMs: 10, sleep: r.sleep });
    expect(value).toBe(1);
    expect(r.waits).toEqual([]);
  });

  it('retries with doubling delays and returns a later success', async () => {
    const r = recorder();
    const seen: number[] = [];
    const value = await withRetry(
      async (attempt) => {
        seen.push(attempt);
        if (attempt < 3) throw new Error(`fail ${attempt}`);
        return 'ok';
      },
      { attempts: 3, initialDelayMs: 100, sleep: r.sleep },
    );
    expect(value).toBe('ok');
    expect(seen).toEqual([1, 2, 3]);
    expect(r.waits).toEqual([100, 200]);
  });

  it('throws the last error after the last attempt', async () => {
    const r = recorder();
    await expect(
      withRetry(async (attempt) => Promise.reject(new Error(`fail ${attempt}`)), { attempts: 3, initialDelayMs: 1, sleep: r.sleep }),
    ).rejects.toThrow('fail 3');
    expect(r.waits).toHaveLength(2);
  });

  it('does not retry errors marked as not retryable', async () => {
    const r = recorder();
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls++;
          throw new Error('permanent');
        },
        { attempts: 5, initialDelayMs: 1, sleep: r.sleep, retryable: (e) => !String(e).includes('permanent') },
      ),
    ).rejects.toThrow('permanent');
    expect(calls).toBe(1);
  });

  it('reports each retry', async () => {
    const r = recorder();
    const reports: [number, number][] = [];
    await withRetry(
      async (attempt) => {
        if (attempt === 1) throw new Error('once');
        return true;
      },
      { attempts: 2, initialDelayMs: 50, sleep: r.sleep, onRetry: (_e, attempt, delay) => reports.push([attempt, delay]) },
    ).catch(() => {});
    expect(reports).toEqual([[1, 50]]);
  });

  it('rejects a non-positive attempt count', async () => {
    await expect(withRetry(async () => 1, { attempts: 0, initialDelayMs: 1 })).rejects.toThrow();
  });
});
