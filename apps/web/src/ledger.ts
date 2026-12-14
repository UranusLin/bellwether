/**
 * The ledger's state machine. Steps run one at a time, in order: a step can
 * run when every step before it is done. A failed step can be run again.
 */
import type { StepResult } from './types';

export const STEP_IDS = ['setup', 'create', 'add', 'pay', 'refuse', 'retire', 'hybrid'] as const;
export type StepId = (typeof STEP_IDS)[number];

export type StepStatus = 'locked' | 'ready' | 'running' | 'done' | 'failed';

export interface StepState {
  readonly status: StepStatus;
  readonly phase?: string;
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
  | { readonly type: 'phase'; readonly id: StepId; readonly text: string }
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

/** The first step that can run next, or undefined when all are done (or one is running). */
export function nextRunnable(state: LedgerState): StepId | undefined {
  return STEP_IDS.find((id) => canRun(state, id));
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
    case 'start':
      if (!canRun(state, action.id)) return state;
      return set(action.id, { status: 'running' });
    case 'phase':
      if (state.steps[action.id].status !== 'running') return state;
      return set(action.id, { status: 'running', phase: action.text });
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
