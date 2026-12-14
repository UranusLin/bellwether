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

/**
 * Content-Security-Policy for the production build. Scripts, styles, fonts
 * and images come only from the page itself; it talks only to the testnet
 * RPC and Friendbot. React sets element styles through the CSSOM, which
 * style-src does not restrict. Not added in `vite dev`, whose hot reload
 * needs inline scripts.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self'",
  'connect-src https://soroban-testnet.stellar.org https://friendbot.stellar.org',
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function contentSecurityPolicy(): Plugin {
  return {
    name: 'bellwether-csp',
    apply: 'build',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }],
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), verifierWasm(), contentSecurityPolicy()],
  // The Stellar SDK and ML-DSA code (about 616 kB, 133 kB gzipped) load in
  // their own chunk after first paint; raise the warning limit above it.
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 700 },
  preview: { port: 4173, strictPort: true },
  test: { include: ['src/**/*.test.ts'] },
});
