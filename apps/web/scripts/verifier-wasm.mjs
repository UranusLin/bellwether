// Rebuilds the Bellwether verifier from contracts/verifier with the Stellar
// CLI and compares it with the copy the web page bundles
// (apps/web/verifier/bellwether_verifier.wasm) and its recorded hash.
//
//   pnpm --filter @bellwether/web verifier-wasm            check only; exit 1 on a difference
//   pnpm --filter @bellwether/web verifier-wasm --update   copy the new build and record its hash
//
// The web build (vite.config.ts) never compiles Rust. It bundles the copy in
// apps/web/verifier/ and fails if that file's SHA-256 differs from
// bellwether_verifier.wasm.sha256. CI (.github/workflows/ci.yml) rebuilds the
// contract and checks that the build matches the same recorded hash.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const built = fileURLToPath(new URL('../../../target/wasm32v1-none/release/bellwether_verifier.wasm', import.meta.url));
const bundled = fileURLToPath(new URL('../verifier/bellwether_verifier.wasm', import.meta.url));
const recordFile = fileURLToPath(new URL('../verifier/bellwether_verifier.wasm.sha256', import.meta.url));

const update = process.argv.includes('--update');
const args = ['contract', 'build', '--package', 'bellwether-verifier', '--locked'];
console.log(`stellar ${args.join(' ')}`);
const r = spawnSync('stellar', args, { cwd: root, stdio: 'inherit' });
if (r.error !== undefined || r.status !== 0) {
  console.error(
    r.error?.code === 'ENOENT'
      ? 'The Stellar CLI (`stellar`) was not found. Install Stellar CLI 30.0.1 and Rust (see README.md, "Build and test").'
      : `the contract build failed (${r.error?.message ?? `exit ${r.status}`})`,
  );
  process.exit(1);
}

const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const builtHash = sha(built);
const recorded = readFileSync(recordFile, 'utf8').split(/\s+/)[0];
console.log(`built     ${builtHash} (${readFileSync(built).length} bytes)`);
console.log(`recorded  ${recorded}`);

if (update) {
  copyFileSync(built, bundled);
  writeFileSync(recordFile, `${builtHash}  bellwether_verifier.wasm\n`);
  console.log('copied the build to apps/web/verifier/ and recorded its hash');
} else if (builtHash !== recorded || sha(bundled) !== recorded) {
  console.error('the build, the bundled copy and the recorded hash do not all match; run with --update after reviewing the change');
  process.exit(1);
} else {
  console.log('the build, the bundled copy and the recorded hash match');
}
