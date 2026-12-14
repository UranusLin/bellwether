// Fails when the verifier contract's constants and this package's disagree.
// Reads the Rust source directly, so no build is needed.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DIGEST_LENGTH, KEY_DATA_LENGTH, MLDSA_CONTEXT, PARAMETER_SETS, sizes } from '../src/index.js';

const LIB_RS = fileURLToPath(new URL('../../../contracts/verifier/src/lib.rs', import.meta.url));
const source = readFileSync(LIB_RS, 'utf8');

function match(re: RegExp): RegExpMatchArray {
  const m = source.match(re);
  if (m === null) throw new Error(`pattern ${re} not found in ${LIB_RS}`);
  return m;
}

/** Reads `Self::MlDsaNN => value,` arms from the body of `fn <name>`. */
function lengthsOf(fn: string): Record<number, number> {
  const body = match(new RegExp(`fn ${fn}\\(self\\)[^{]*\\{([\\s\\S]*?)\\n    \\}`))[1]!;
  const out: Record<number, number> = {};
  for (const arm of body.matchAll(/Self::MlDsa(\d+)\s*=>\s*(\d+)/g)) out[Number(arm[1])] = Number(arm[2]);
  return out;
}

describe('constants shared with contracts/verifier/src/lib.rs', () => {
  it('uses the same ML-DSA context string', () => {
    const rust = match(/pub const CONTEXT: &\[u8\] = b"([^"]*)";/)[1]!;
    expect(new TextDecoder().decode(MLDSA_CONTEXT)).toBe(rust);
  });

  it('uses the same key data and message lengths', () => {
    expect(Number(match(/pub const KEY_DATA_LEN: u32 = (\d+);/)[1])).toBe(KEY_DATA_LENGTH);
    expect(Number(match(/pub const MESSAGE_LEN: u32 = (\d+);/)[1])).toBe(DIGEST_LENGTH);
  });

  it('uses the same tags and lengths for every parameter set', () => {
    const tags = [...match(/fn tag\(self\)[^{]*\{([\s\S]*?)\n    \}/)[1]!.matchAll(/Self::MlDsa(\d+)\s*=>\s*(\d+)/g)];
    expect(tags.map((t) => [Number(t[1]), Number(t[2])])).toEqual(PARAMETER_SETS.map((s) => [s, s]));
    const pk = lengthsOf('public_key_len');
    const sig = lengthsOf('signature_len');
    for (const set of PARAMETER_SETS) {
      expect(pk[set]).toBe(sizes(set).publicKey);
      expect(sig[set]).toBe(sizes(set).signature);
    }
  });
});
