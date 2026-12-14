import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const WASM = fileURLToPath(new URL('../../../target/wasm32v1-none/release/bellwether_verifier.wasm', import.meta.url));

/** A cold build downloads the Rust toolchain and crates; allow plenty of time. */
const BUILD_TIMEOUT_MS = 30 * 60 * 1000;

export class VerifierBuildError extends Error {
  override name = 'VerifierBuildError';
}

/**
 * Builds the verifier contract with `stellar contract build` and returns the
 * Wasm. The build's own output is shown as it runs. Cargo rebuilds only when
 * the source changed, so this takes about a second once a build exists. The
 * walkthrough always builds its own; the copy in apps/web/verifier/ is only
 * for the web demo.
 */
export function buildVerifierWasm(print: (line: string) => void = console.log): Uint8Array {
  const args = ['contract', 'build', '--package', 'bellwether-verifier', '--locked'];
  print('  Building the verifier contract with `stellar contract build`. The first run in a new');
  print('  clone compiles it, and on a new machine also downloads the Rust toolchain and crates,');
  print('  which can take several minutes. Build output follows.');
  const result = spawnSync('stellar', args, { cwd: REPO_ROOT, stdio: 'inherit', timeout: BUILD_TIMEOUT_MS });
  if (result.error !== undefined) {
    const code = (result.error as NodeJS.ErrnoException).code;
    throw new VerifierBuildError(
      code === 'ENOENT'
        ? 'The Stellar CLI (`stellar`) was not found. Install Stellar CLI 30.0.1 or later and Rust ' +
            '(rustup reads rust-toolchain.toml), then run `pnpm demo` again. See README.md, "How to run".'
        : code === 'ETIMEDOUT'
          ? `\`stellar ${args.join(' ')}\` did not finish within ${BUILD_TIMEOUT_MS / 60_000} minutes. ` +
            'Run it by hand in the repository root to see where it stops, then run `pnpm demo` again.'
          : `could not run the Stellar CLI: ${result.error.message}`,
    );
  }
  if (result.status !== 0) {
    throw new VerifierBuildError(
      `\`stellar ${args.join(' ')}\` failed (exit ${result.status ?? `signal ${result.signal}`}); see its output above.`,
    );
  }
  return new Uint8Array(readFileSync(WASM));
}
