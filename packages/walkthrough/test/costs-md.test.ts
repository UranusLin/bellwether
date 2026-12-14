import { describe, expect, it } from 'vitest';
import { currentRevision, revisionText } from '../src/costs-md.js';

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
