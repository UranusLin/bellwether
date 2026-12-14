/** Retrying calls to services that fail transiently, such as Friendbot or an RPC. */

export interface RetryOptions {
  /** Total attempts, including the first. */
  readonly attempts: number;
  /** Delay before the second attempt; it doubles after each failure. */
  readonly initialDelayMs: number;
  /** Return false for errors that retrying cannot fix; they are thrown at once. Default: retry all. */
  readonly retryable?: (error: unknown) => boolean;
  /** Called before each wait, for logging. */
  readonly onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
  /** Replaceable for tests. */
  readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * Calls `fn` until it succeeds or `attempts` calls have failed, waiting
 * `initialDelayMs`, then twice as long, and so on between attempts. Throws the
 * last error.
 */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions): Promise<T> {
  if (!Number.isInteger(opts.attempts) || opts.attempts < 1) throw new Error('attempts must be a positive integer');
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let delay = opts.initialDelayMs;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      if (attempt >= opts.attempts || (opts.retryable !== undefined && !opts.retryable(error))) throw error;
      opts.onRetry?.(error, attempt, delay);
      await sleep(delay);
      delay *= 2;
    }
  }
}
