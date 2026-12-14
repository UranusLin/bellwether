import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { costTable, COST_NOTES, type CostRow } from './costs.js';
import { EXPLORER_TX, NETWORK_PASSPHRASE } from './config.js';
import { REPO_ROOT } from './verifier-wasm.js';

const COSTS_MD = fileURLToPath(new URL('../../../docs/costs.md', import.meta.url));

/** Writes docs/costs.md with the measured table, the date, the network and the commit. */
export function writeCostsMarkdown(rows: readonly CostRow[]): string {
  const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  const commit = git('rev-parse', 'HEAD');
  const dirty = git('status', '--porcelain') !== '';
  const date = new Date().toISOString().slice(0, 10);
  const lines = [
    '# Costs',
    '',
    `Measured by \`pnpm costs\` on Stellar testnet (\`${NETWORK_PASSPHRASE}\`) on ${date} (UTC), at commit \`${commit}\`${dirty ? ' (with uncommitted changes)' : ''}.`,
    'This file is generated; `pnpm demo` prints the same table without writing it.',
    '',
    '```text',
    costTable(rows),
    '```',
    '',
    ...COST_NOTES,
    '',
    'Transactions (steady state):',
    '',
    ...rows.map((r) => `- ${r.mode}: [${r.steady.hash}](${EXPLORER_TX}${r.steady.hash})`),
    '',
  ];
  mkdirSync(dirname(COSTS_MD), { recursive: true });
  writeFileSync(COSTS_MD, lines.join('\n'));
  return 'docs/costs.md';
}
