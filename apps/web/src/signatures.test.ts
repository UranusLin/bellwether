import { describe, expect, it } from 'vitest';
import { initialLedger, ledgerReducer, type LedgerAction } from './ledger';
import { latestSignatures } from './signatures';
import type { StepResult, TxRecord } from './types';

const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill);
const tx = (hash: string, sigs: { label: string; data: Uint8Array }[]): TxRecord => ({
  label: `tx ${hash}`,
  hash,
  feeCharged: 100n,
  rentFeeCharged: undefined,
  envelopeBytes: 500,
  sigBytes: sigs.reduce((n, s) => n + s.data.length, 0),
  signedBy: sigs.map((s) => s.label).join(' + '),
  signatures: sigs,
});
const result = (txs: TxRecord[]): StepResult => ({ txs, refusals: [], checks: [], elapsedMs: 1 });
const play = (actions: LedgerAction[]) => actions.reduce(ledgerReducer, initialLedger());

const ED = { label: 'classical key A', data: bytes(64, 7) };
const ML = { label: 'ML-DSA key A', data: Uint8Array.from({ length: 5261 }, (_, i) => (i < 1952 ? 1 : 2)) };

describe('latestSignatures', () => {
  it('is empty before anything was signed', () => {
    expect(latestSignatures(initialLedger())).toEqual({});
  });

  it('splits ML-DSA signature data into public key and signature', () => {
    const l = play([
      { type: 'start', id: 'setup' },
      { type: 'succeed', id: 'setup', result: result([]) },
      { type: 'start', id: 'create' },
      { type: 'succeed', id: 'create', result: result([]) },
      { type: 'start', id: 'add' },
      { type: 'succeed', id: 'add', result: result([tx('aa', [ED])]) },
      { type: 'start', id: 'pay' },
      { type: 'phase', id: 'pay', text: 'submitted', submitted: { hash: 'bb', label: 'pay', signatures: [ML] } },
    ]);
    const seen = latestSignatures(l);
    expect(seen.ed25519).toMatchObject({ txHash: 'aa', status: 'confirmed', step: 'add' });
    expect(seen.ed25519!.signature).toHaveLength(64);
    expect(seen.mlDsa).toMatchObject({ txHash: 'bb', status: 'submitted', step: 'pay', signer: 'ML-DSA key A' });
    expect(seen.mlDsa!.publicKey).toHaveLength(1952);
    expect(seen.mlDsa!.signature).toHaveLength(3309);
    expect(seen.mlDsa!.signature.every((b) => b === 2)).toBe(true);

    const confirmed = ledgerReducer(l, { type: 'phase', id: 'pay', text: 'confirmed', confirmed: tx('bb', [ML]) });
    expect(latestSignatures(confirmed).mlDsa).toMatchObject({ txHash: 'bb', status: 'confirmed' });
    expect(confirmed.steps.pay.live?.pending).toBeUndefined();
  });

  it('takes both signatures of a hybrid authorization from one transaction', () => {
    const l = play([
      { type: 'start', id: 'setup' },
      { type: 'phase', id: 'setup', text: 'x', confirmed: tx('cc', [ED, ML]) },
    ]);
    const seen = latestSignatures(l);
    expect(seen.ed25519?.txHash).toBe('cc');
    expect(seen.mlDsa?.txHash).toBe('cc');
  });
});
