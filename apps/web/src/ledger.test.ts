import { describe, expect, it } from 'vitest';
import { allDone, canRun, initialLedger, isBusy, ledgerReducer, STEP_IDS, type LedgerState, type StepId } from './ledger';

const runnable = (s: LedgerState): StepId[] => STEP_IDS.filter((id) => canRun(s, id));
import type { StepResult, TxRecord } from './types';

const result: StepResult = { txs: [], refusals: [], checks: [], elapsedMs: 1 };

function runToDone(state: LedgerState, id: (typeof STEP_IDS)[number]): LedgerState {
  return ledgerReducer(ledgerReducer(state, { type: 'start', id }), { type: 'succeed', id, result });
}

describe('ledger state machine', () => {
  it('starts with only the first step ready', () => {
    const s = initialLedger();
    expect(STEP_IDS.map((id) => s.steps[id].status)).toEqual(['ready', 'locked', 'locked', 'locked', 'locked', 'locked', 'locked']);
    expect(runnable(s)).toEqual(['setup']);
  });

  it('unlocks steps in order', () => {
    let s = initialLedger();
    expect(canRun(s, 'create')).toBe(false);
    expect(ledgerReducer(s, { type: 'start', id: 'create' })).toBe(s);
    s = runToDone(s, 'setup');
    expect(s.steps.setup.status).toBe('done');
    expect(s.steps.create.status).toBe('ready');
    expect(s.steps.add.status).toBe('locked');
    expect(runnable(s)).toEqual(['create']);
  });

  it('runs one step at a time', () => {
    let s = runToDone(initialLedger(), 'setup');
    s = ledgerReducer(s, { type: 'start', id: 'create' });
    expect(isBusy(s)).toBe(true);
    expect(canRun(s, 'create')).toBe(false);
    expect(runnable(s)).toEqual([]);
    s = ledgerReducer(s, { type: 'phase', id: 'create', text: 'simulating' });
    expect(s.steps.create.phase).toBe('simulating');
  });

  it('ignores results for a step that is not running', () => {
    const s = initialLedger();
    expect(ledgerReducer(s, { type: 'succeed', id: 'setup', result })).toBe(s);
    expect(ledgerReducer(s, { type: 'fail', id: 'setup', error: 'x' })).toBe(s);
    expect(ledgerReducer(s, { type: 'phase', id: 'setup', text: 'x' })).toBe(s);
  });

  it('keeps a failed step runnable, with its partial result, and stops run-all', () => {
    let s = ledgerReducer(initialLedger(), { type: 'runAll', on: true });
    s = ledgerReducer(s, { type: 'start', id: 'setup' });
    s = ledgerReducer(s, { type: 'fail', id: 'setup', error: 'friendbot down', partial: result });
    expect(s.steps.setup).toEqual({ status: 'failed', error: 'friendbot down', result });
    expect(s.runningAll).toBe(false);
    expect(s.steps.create.status).toBe('locked');
    expect(runnable(s)).toEqual(['setup']);
    s = runToDone(s, 'setup');
    expect(s.steps.setup.error).toBeUndefined();
  });

  it('keeps a failed step’s confirmed transactions on screen when it runs again', () => {
    const tx = (hash: string): TxRecord => ({ label: hash, hash, feeCharged: 100n, rentFeeCharged: undefined, envelopeBytes: 1, sigBytes: null, signedBy: 'x' });
    let s = runToDone(initialLedger(), 'setup');
    s = ledgerReducer(s, { type: 'start', id: 'create' });
    s = ledgerReducer(s, { type: 'phase', id: 'create', text: 'confirmed', confirmed: tx('a') });
    s = ledgerReducer(s, { type: 'fail', id: 'create', error: 'lost', partial: { ...result, txs: [tx('a')] } });
    s = ledgerReducer(s, { type: 'start', id: 'create' });
    expect(s.steps.create.status).toBe('running');
    expect(s.steps.create.live?.confirmed.map((t) => t.hash)).toEqual(['a']);
    // A newly confirmed transaction joins it; a repeated report of the old one does not double it.
    s = ledgerReducer(s, { type: 'phase', id: 'create', text: 'confirmed', confirmed: tx('a') });
    s = ledgerReducer(s, { type: 'phase', id: 'create', text: 'confirmed', confirmed: tx('b') });
    expect(s.steps.create.live?.confirmed.map((t) => t.hash)).toEqual(['a', 'b']);
    // A step that was never failed starts empty.
    expect(ledgerReducer(runToDone(initialLedger(), 'setup'), { type: 'start', id: 'create' }).steps.create).toEqual({ status: 'running' });
  });

  it('reports when every step is done, and resets', () => {
    let s = initialLedger();
    for (const id of STEP_IDS) s = runToDone(s, id);
    expect(allDone(s)).toBe(true);
    expect(runnable(s)).toEqual([]);
    expect(ledgerReducer(s, { type: 'reset' })).toEqual(initialLedger());
  });
});
