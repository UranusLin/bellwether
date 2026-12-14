/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const WASM = fileURLToPath(new URL('./verifier/bellwether_verifier.wasm', import.meta.url));
const RECORDED = fileURLToPath(new URL('./verifier/bellwether_verifier.wasm.sha256', import.meta.url));
const VIRTUAL = 'virtual:verifier-wasm';

/**
 * Bundles the verifier Wasm (built from contracts/verifier with
 * `stellar contract build`; see scripts/verifier-wasm.mjs) into the page as
 * `virtual:verifier-wasm`. The build fails if the file's SHA-256 differs from
 * the hash recorded next to it, so the page can only ship that exact binary.
 */
function verifierWasm(): Plugin {
  return {
    name: 'bellwether-verifier-wasm',
    resolveId: (id) => (id === VIRTUAL ? `\0${VIRTUAL}` : undefined),
    load(id) {
      if (id !== `\0${VIRTUAL}`) return undefined;
      this.addWatchFile(WASM);
      this.addWatchFile(RECORDED);
      const wasm = readFileSync(WASM);
      const sha256 = createHash('sha256').update(wasm).digest('hex');
      const recorded = readFileSync(RECORDED, 'utf8').split(/\s+/)[0];
      if (sha256 !== recorded) {
        this.error(
          `verifier/bellwether_verifier.wasm has SHA-256 ${sha256}, but bellwether_verifier.wasm.sha256 records ${recorded}. ` +
            'Run `pnpm --filter @bellwether/web verifier-wasm` to rebuild and compare.',
        );
      }
      return `export const wasmBase64 = ${JSON.stringify(wasm.toString('base64'))};\nexport const wasmSha256 = ${JSON.stringify(sha256)};\n`;
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), verifierWasm()],
  // The Stellar SDK and ML-DSA code (about 616 kB, 133 kB gzipped) load in
  // their own chunk after first paint; raise the warning limit above it.
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 700 },
  preview: { port: 4173, strictPort: true },
  test: { include: ['src/**/*.test.ts'] },
});
