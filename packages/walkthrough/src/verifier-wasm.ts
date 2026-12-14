import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const WASM = fileURLToPath(new URL('../../../target/wasm32v1-none/release/bellwether_verifier.wasm', import.meta.url));

export class VerifierBuildError extends Error {
  override name = 'VerifierBuildError';
}

/**
 * Builds the verifier contract with `stellar contract build` and returns the
 * Wasm. Cargo rebuilds only when the source changed, so this takes about a
 * second once a build exists. No prebuilt Wasm is kept in the repository.
 */
export function buildVerifierWasm(_print?: (line: string) => void): Uint8Array {
  const args = ['contract', 'build', '--package', 'bellwether-verifier', '--locked'];
  const result = spawnSync('stellar', args, { cwd: REPO_ROOT, encoding: 'utf8' });
  if (result.error !== undefined) {
    const missing = (result.error as NodeJS.ErrnoException).code === 'ENOENT';
    throw new VerifierBuildError(
      missing
        ? 'The Stellar CLI (`stellar`) was not found. Install Stellar CLI 30.0.1 or later and Rust ' +
            '(rustup reads rust-toolchain.toml), then run `pnpm demo` again. See README.md, "How to run".'
        : `could not run the Stellar CLI: ${result.error.message}`,
    );
  }
  if (result.status !== 0) {
    throw new VerifierBuildError(
      `\`stellar ${args.join(' ')}\` failed (exit ${result.status}):\n${(result.stderr || result.stdout).trim()}`,
    );
  }
  return new Uint8Array(readFileSync(WASM));
}
