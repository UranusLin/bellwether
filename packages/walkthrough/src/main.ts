/**
 * `pnpm demo`: runs the walkthrough against Stellar testnet and prints a
 * summary. Exits with status 1 on any failure.
 *
 *   --quick           steps 1 to 3 only
 *   --write-costs     also write docs/costs.md (used by `pnpm costs`)
 *   --local-upstream  build OpenZeppelin's account and ed25519 verifier from
 *                     pinned source instead of using testnet's copies (tests
 *                     the fallback used after a testnet reset)
 */
import { runWalkthrough } from './flow.js';
import { writeCostsMarkdown } from './costs-md.js';
import { summaryTable } from './report.js';
import { VerifierBuildError } from './verifier-wasm.js';

const args = new Set(process.argv.slice(2));
const quick = args.has('--quick');
const writeCosts = args.has('--write-costs');
const localUpstream = args.has('--local-upstream');
if (quick && writeCosts) {
  console.error('--write-costs needs the full run; drop --quick');
  process.exit(2);
}

const started = Date.now();
console.log(`Bellwether walkthrough on Stellar testnet${quick ? ', steps 1 to 3 (--quick)' : ''}`);
console.log('No keys or settings are read; every run starts from new accounts.');
console.log('');

try {
  const result = await runWalkthrough((line) => console.log(line), { quick, localUpstream });
  const seconds = ((Date.now() - started) / 1000).toFixed(0);
  console.log('');
  console.log('Summary');
  console.log(`  verifier    ${result.verifier}`);
  console.log(`  account A   ${result.a.account}${quick ? '' : ' (ML-DSA-65 key only, after step 5)'}`);
  if (result.b) console.log(`  account B   ${result.b.account} (hybrid rule only)`);
  if (result.step8?.m) console.log(`  account M   ${result.step8.m.account} (keys on Manatee Wallet's verifier)`);
  else if (result.step8) console.log(`  account M   step 8 ${result.step8.error === undefined ? 'was skipped' : 'failed'}, see above`);
  if (result.asset) console.log(`  asset       ${result.asset.code} issued by ${result.asset.issuer} (locked), contract ${result.asset.sac}`);
  console.log(`  refused     ${result.negativeChecks.length} invalid authorizations`);
  console.log('');
  console.log(summaryTable(result.rows));
  console.log('');
  console.log('Fees are what the network charged, in stroops (1 XLM = 10,000,000 stroops).');
  console.log('Instructions are the budget declared from the enforcing simulation, not a measurement.');
  if (writeCosts && result.costs) {
    const path = writeCostsMarkdown(result.costs, result.step8?.costs);
    console.log(`Wrote ${path}.`);
  }
  console.log(`Done in ${seconds} s.`);
  // Steps 1 to 7 are reported above, but a failure in step 8 still fails the run.
  if (result.step8?.error !== undefined) {
    console.error(`FAILED: step 8 (Manatee Wallet's verifier): ${result.step8.error}`);
    process.exitCode = 1;
  }
} catch (e) {
  console.log('');
  if (e instanceof VerifierBuildError) {
    console.error(`FAILED: ${e.message}`);
  } else {
    console.error('FAILED:', e instanceof Error ? (e.stack ?? e.message) : e);
  }
  process.exitCode = 1;
}
