import { describe, expect, it } from 'vitest';
import { costsJson, currentRevision, revisionText } from '../src/costs-md.js';
import type { CostRow } from '../src/costs.js';

describe('the commit named in docs/costs.md', () => {
  it('is the checkout HEAD, marked when the tree has changes', () => {
    const clean = currentRevision((args) => (args[0] === 'rev-parse' ? 'abc123' : ''));
    expect(clean).toEqual({ commit: 'abc123', dirty: false });
    expect(revisionText(clean)).toBe('at commit `abc123`');
    const dirty = currentRevision((args) => (args[0] === 'rev-parse' ? 'abc123' : ' M README.md'));
    expect(revisionText(dirty)).toBe('at commit `abc123` (with uncommitted changes)');
  });

  it('is reported as unknown outside a git checkout', () => {
    const r = currentRevision(() => {
      throw new Error('fatal: not a git repository');
    });
    expect(r).toEqual({ commit: undefined, dirty: false });
    expect(revisionText(r)).toBe('at an unknown commit (not run from a git checkout)');
  });
});

describe('docs/costs.json', () => {
  const row = (mode: string): CostRow => {
    const fees = {
      parts: { instructions: 1n, readEntries: 1n, writeEntries: 1n, readBytes: 1n, writeBytes: 1n, historical: 1n, bandwidth: 1n },
      eventsAndReturn: 1n,
      rent: 1n,
      inclusion: 1n,
    } as CostRow['steadyFees'];
    const outcome = { hash: 'ab', feeCharged: 10n, envelopeBytes: 1 } as CostRow['steady'];
    return { mode, sigDataBytes: 1, first: outcome, steady: outcome, firstFees: fees, steadyFees: fees };
  };

  it("keeps the rows of Manatee Wallet's verifier apart from Bellwether's, which the web page shows", () => {
    const json = costsJson([row('own')], '2026-12-24', { commit: 'abc', dirty: false }, [row('manatee')]);
    expect(json.rows.map((r) => r.mode)).toEqual(['own']);
    expect(json.manateeRows?.map((r) => r.mode)).toEqual(['manatee']);
    expect(costsJson([row('own')], '2026-12-24', { commit: 'abc', dirty: false })).not.toHaveProperty('manateeRows');
  });
});
