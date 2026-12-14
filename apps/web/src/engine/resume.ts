/**
 * What to do when a step runs again after a failure, for a transaction the
 * earlier attempt already signed and submitted. The network applies one
 * signed transaction at most once, but a newly built transaction for the
 * same action would be applied again, so the page first asks what became
 * of the old one.
 */

/** What the RPC reports for the earlier transaction's hash. */
export type EarlierStatus = 'SUCCESS' | 'FAILED' | 'NOT_FOUND';

/**
 * - `reuse`: it landed; take its result from the chain and send nothing.
 * - `resubmit`: not seen, but it can still land; submit the same signed
 *   transaction again, which the network applies at most once.
 * - `resend`: it failed, or can no longer land; build a new transaction.
 */
export type ResumeDecision = 'reuse' | 'resubmit' | 'resend';

/** Seconds after a transaction's maxTime before a missing transaction is treated as never landing. */
export const EXPIRY_MARGIN_SECONDS = 15;

export function decideResume(status: EarlierStatus, nowSeconds: number, maxTimeSeconds: number): ResumeDecision {
  switch (status) {
    case 'SUCCESS':
      return 'reuse';
    case 'FAILED':
      return 'resend';
    case 'NOT_FOUND':
      // maxTime 0 means no upper time bound: the same transaction could still land.
      if (maxTimeSeconds === 0) return 'resubmit';
      return nowSeconds > maxTimeSeconds + EXPIRY_MARGIN_SECONDS ? 'resend' : 'resubmit';
  }
}
