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

/**
 * True for failures of the transport rather than of the request: the
 * connection failed or was reset, the request timed out, or the server
 * answered HTTP 429 or 5xx. Contract, simulation and transaction errors, and
 * JSON-RPC error objects, are not transient.
 */
export function isTransientError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const status = (error as { response?: { status?: unknown } }).response?.status;
  if (typeof status === 'number') return status === 429 || status >= 500;
  if (!(error instanceof Error)) return false;
  const text = `${error.name} ${error.message} ${String((error as { code?: unknown }).code ?? '')} ${String(
    (error as { cause?: { code?: unknown } }).cause?.code ?? '',
  )}`;
  return /fetch failed|Failed to fetch|Load failed|NetworkError|network error|socket hang up|timeout of \d+ms exceeded|TimeoutError|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|UND_ERR/i.test(
    text,
  );
}

/** Retry policy for RPC calls: up to 4 attempts, 1, 2 and 4 seconds apart, transport errors only. */
export const RPC_RETRY: RetryOptions = { attempts: 4, initialDelayMs: 1000, retryable: isTransientError };

/** Calls `fn` with {@link RPC_RETRY}, or with `opts` merged over it. */
export function withRpcRetry<T>(fn: () => Promise<T>, opts: Partial<RetryOptions> = {}): Promise<T> {
  return withRetry(fn, { ...RPC_RETRY, ...opts });
}
