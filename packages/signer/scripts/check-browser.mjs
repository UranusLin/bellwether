// Bundles the package for browsers with esbuild. Fails if the source, or
// anything it imports, needs a Node built-in module (`node:fs`, `buffer`, ...)
// that has no browser replacement. Part of `pnpm test`.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const result = await build({
  entryPoints: [entry],
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  write: false,
  logLevel: 'silent',
  metafile: true,
}).catch((e) => {
  console.error('browser bundle failed:');
  for (const err of e.errors ?? [e]) console.error(`  ${err.text ?? err}${err.location ? ` (${err.location.file})` : ''}`);
  process.exit(1);
});

const inputs = Object.keys(result.metafile.inputs);
const nodeOnly = inputs.filter((p) => /^(node:|buffer$|crypto$|fs$|path$)/.test(p));
if (nodeOnly.length > 0) {
  console.error(`browser bundle pulls in Node modules: ${nodeOnly.join(', ')}`);
  process.exit(1);
}
const bytes = result.outputFiles.reduce((n, f) => n + f.contents.length, 0);
console.log(`browser bundle ok: ${inputs.length} inputs, ${(bytes / 1024).toFixed(0)} KiB`);
