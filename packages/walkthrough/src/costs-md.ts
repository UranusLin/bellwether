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
  /** The commit hash, or undefined outside a git checkout. */
  readonly commit: string | undefined;
  readonly dirty: boolean;
}

/** The checkout's commit, or no commit when git or the checkout is missing. */
export function currentRevision(run: (args: string[]) => string = gitIn(REPO_ROOT)): Revision {
  try {
    const commit = run(['rev-parse', 'HEAD']);
    return { commit, dirty: run(['status', '--porcelain']) !== '' };
  } catch {
    return { commit: undefined, dirty: false };
  }
}

function gitIn(cwd: string) {
  return (args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

export function revisionText(r: Revision): string {
  if (r.commit === undefined) return 'at an unknown commit (not run from a git checkout)';
  return `at commit \`${r.commit}\`${r.dirty ? ' (with uncommitted changes)' : ''}`;
}

/**
 * The measured rows as plain JSON, for the web page. Stroops are numbers.
 * `rows` holds Bellwether's own signing modes, which the page shows; step 8's
 * transfers through Manatee Wallet's verifier are kept apart in `manateeRows`.
 */
export function costsJson(rows: readonly CostRow[], date: string, r: Revision, manateeRows: readonly CostRow[] = []) {
  const n = (v: bigint) => Number(v);
  const plain = (row: CostRow) => ({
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
  });
  return {
    network: NETWORK_PASSPHRASE,
    date,
    commit: r.commit ?? null,
    dirty: r.dirty,
    rows: rows.map(plain),
    ...(manateeRows.length > 0 ? { manateeRows: manateeRows.map(plain) } : {}),
  };
}

/** Writes docs/costs.md and docs/costs.json with the measured tables, the date, the network and the commit. */
export function writeCostsMarkdown(own: readonly CostRow[], manatee: readonly CostRow[] = []): string {
  const rows = [...own, ...manatee];
  const revision = currentRevision();
  if (revision.commit === undefined) console.log('Not in a git checkout: docs/costs.md will say the commit is unknown.');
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
  writeFileSync(COSTS_JSON, `${JSON.stringify(costsJson(own, date, revision, manatee), null, 2)}\n`);
  return 'docs/costs.md and docs/costs.json';
}
