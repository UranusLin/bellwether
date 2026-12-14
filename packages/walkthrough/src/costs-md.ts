import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { breakdownTable, costNotes, costTable, type CostRow } from './costs.js';
import { EXPLORER_TX, NETWORK_PASSPHRASE } from './config.js';
import { REPO_ROOT } from './verifier-wasm.js';

const COSTS_MD = fileURLToPath(new URL('../../../docs/costs.md', import.meta.url));
const COSTS_JSON = fileURLToPath(new URL('../../../docs/costs.json', import.meta.url));

export interface Revision {
  readonly commit: string | undefined;
  readonly dirty: boolean;
}

function currentRevision(): Revision {
  const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  return { commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain') !== '' };
}

function revisionText(r: Revision): string {
  return `at commit \`${r.commit}\`${r.dirty ? ' (with uncommitted changes)' : ''}`;
}

/** The measured rows as plain JSON, for the web page. Stroops are numbers. */
export function costsJson(rows: readonly CostRow[], date: string, r: Revision) {
  const n = (v: bigint) => Number(v);
  return {
    network: NETWORK_PASSPHRASE,
    date,
    commit: r.commit ?? null,
    dirty: r.dirty,
    rows: rows.map((row) => ({
      mode: row.mode,
      sigDataBytes: row.sigDataBytes,
      steady: {
        hash: row.steady.hash,
        feeCharged: n(row.steady.feeCharged),
        txBytes: row.steady.envelopeBytes,
        instructions: row.steady.resources?.instructions ?? null,
        parts: {
          txSize: n(row.steadyFees.parts.historical + row.steadyFees.parts.bandwidth),
          cpu: n(row.steadyFees.parts.instructions),
          ledgerEntries: n(row.steadyFees.parts.readEntries + row.steadyFees.parts.writeEntries),
          ledgerBytes: n(row.steadyFees.parts.readBytes + row.steadyFees.parts.writeBytes),
          events: n(row.steadyFees.eventsAndReturn),
          rent: n(row.steadyFees.rent),
          inclusion: n(row.steadyFees.inclusion),
        },
      },
      first: {
        hash: row.first.hash,
        feeCharged: n(row.first.feeCharged),
        rent: n(row.firstFees.rent),
      },
    })),
  };
}

/** Writes docs/costs.md and docs/costs.json with the measured tables, the date, the network and the commit. */
export function writeCostsMarkdown(rows: readonly CostRow[]): string {
  const revision = currentRevision();
  const date = new Date().toISOString().slice(0, 10);
  const lines = [
    '# Costs',
    '',
    `Measured by \`pnpm costs\` on Stellar testnet (\`${NETWORK_PASSPHRASE}\`) on ${date} (UTC), ${revisionText(revision)}.`,
    'This file and `costs.json` are generated; `pnpm demo` prints the same tables without writing them.',
    '',
    '```text',
    costTable(rows),
    '```',
    '',
    'Steady-state fee by part, in stroops:',
    '',
    '```text',
    breakdownTable(rows),
    '```',
    '',
    ...costNotes(rows),
    '',
    'Transactions (first use, then steady state):',
    '',
    ...rows.map((r) => `- ${r.mode}: [${r.first.hash.slice(0, 12)}…](${EXPLORER_TX}${r.first.hash}), [${r.steady.hash.slice(0, 12)}…](${EXPLORER_TX}${r.steady.hash})`),
    '',
  ];
  mkdirSync(dirname(COSTS_MD), { recursive: true });
  writeFileSync(COSTS_MD, lines.join('\n'));
  writeFileSync(COSTS_JSON, `${JSON.stringify(costsJson(rows, date, revision), null, 2)}\n`);
  return 'docs/costs.md and docs/costs.json';
}
