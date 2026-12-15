/**
 * The ledger's state machine. Steps run one at a time, in order: a step can
 * run when every step before it is done. A failed step can be run again.
 */
import type { Phase, StepResult, TxRecord } from './types';

export const STEP_IDS = ['setup', 'create', 'add', 'pay', 'refuse', 'retire', 'hybrid'] as const;
export type StepId = (typeof STEP_IDS)[number];

export type StepStatus = 'locked' | 'ready' | 'running' | 'done' | 'failed';

/** Transactions of the running step, as the engine reports them. */
export interface LiveTxs {
  /** Submitted and not yet confirmed. */
  readonly pending?: NonNullable<Phase['submitted']>;
  readonly confirmed: readonly TxRecord[];
}

export interface StepState {
  readonly status: StepStatus;
  readonly phase?: string;
  readonly live?: LiveTxs;
  readonly result?: StepResult;
  readonly error?: string;
}

export interface LedgerState {
  readonly steps: Readonly<Record<StepId, StepState>>;
  /** True while "Run all" is playing the sequence. */
  readonly runningAll: boolean;
}

export type LedgerAction =
  | { readonly type: 'start'; readonly id: StepId }
  | { readonly type: 'phase'; readonly id: StepId; readonly text: string; readonly submitted?: Phase['submitted']; readonly confirmed?: TxRecord }
  | { readonly type: 'succeed'; readonly id: StepId; readonly result: StepResult }
  | { readonly type: 'fail'; readonly id: StepId; readonly error: string; readonly partial?: StepResult }
  | { readonly type: 'runAll'; readonly on: boolean }
  | { readonly type: 'reset' };

export function initialLedger(): LedgerState {
  const steps = Object.fromEntries(STEP_IDS.map((id, i) => [id, { status: i === 0 ? 'ready' : 'locked' }])) as Record<
    StepId,
    StepState
  >;
  return { steps, runningAll: false };
}

export function isBusy(state: LedgerState): boolean {
  return STEP_IDS.some((id) => state.steps[id].status === 'running');
}

export function canRun(state: LedgerState, id: StepId): boolean {
  const s = state.steps[id].status;
  return !isBusy(state) && (s === 'ready' || s === 'failed');
}

export function allDone(state: LedgerState): boolean {
  return STEP_IDS.every((id) => state.steps[id].status === 'done');
}

export function ledgerReducer(state: LedgerState, action: LedgerAction): LedgerState {
  const set = (id: StepId, next: StepState, extra: Partial<Record<StepId, StepState>> = {}): LedgerState => ({
    ...state,
    steps: { ...state.steps, [id]: next, ...extra },
  });
  switch (action.type) {
    case 'reset':
      return initialLedger();
    case 'runAll':
      return { ...state, runningAll: action.on };
    case 'start': {
      if (!canRun(state, action.id)) return state;
      // Running a failed step again: the engine does not report actions that
      // already succeeded (it reuses their results), so its confirmed
      // transactions are carried over and stay on the page while it runs.
      const prev = state.steps[action.id];
      const kept = prev.status === 'failed' ? (prev.result?.txs ?? prev.live?.confirmed ?? []) : [];
      return set(action.id, kept.length > 0 ? { status: 'running', live: { confirmed: [...kept] } } : { status: 'running' });
    }
    case 'phase': {
      const current = state.steps[action.id];
      if (current.status !== 'running') return state;
      return set(action.id, { status: 'running', phase: action.text, live: nextLive(current.live, action) });
    }
    case 'succeed': {
      if (state.steps[action.id].status !== 'running') return state;
      const next = STEP_IDS[STEP_IDS.indexOf(action.id) + 1];
      const unlock = next !== undefined && state.steps[next].status === 'locked' ? { [next]: { status: 'ready' } } : {};
      return set(action.id, { status: 'done', result: action.result }, unlock as Partial<Record<StepId, StepState>>);
    }
    case 'fail':
      if (state.steps[action.id].status !== 'running') return state;
      return {
        ...set(action.id, action.partial === undefined ? { status: 'failed', error: action.error } : { status: 'failed', error: action.error, result: action.partial }),
        runningAll: false,
      };
  }
}

function nextLive(live: LiveTxs | undefined, action: { submitted?: Phase['submitted']; confirmed?: TxRecord }): LiveTxs {
  let next: LiveTxs = live ?? { confirmed: [] };
  if (action.submitted !== undefined) next = { ...next, pending: action.submitted };
  const done = action.confirmed;
  if (done !== undefined && !next.confirmed.some((t) => t.hash === done.hash)) {
    next = { confirmed: [...next.confirmed, done], ...(next.pending !== undefined && next.pending.hash !== done.hash ? { pending: next.pending } : {}) };
  }
  return next;
}
