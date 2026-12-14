/**
 * `pnpm demo`: runs the walkthrough against Stellar testnet and prints a
 * summary. Exits with status 1 on any failure.
 */
import { runWalkthrough } from './flow.js';
import { summaryTable } from './report.js';
import { VerifierBuildError } from './verifier-wasm.js';

const started = Date.now();
console.log('Bellwether walkthrough on Stellar testnet (no keys or settings are read; every run starts fresh)');
console.log('');

try {
  const result = await runWalkthrough((line) => console.log(line));
  const seconds = ((Date.now() - started) / 1000).toFixed(0);
  console.log('');
  console.log('Summary');
  console.log(`  account   ${result.account}`);
  console.log(`  verifier  ${result.verifier}`);
  console.log(`  rules     ${result.classicalRuleId} = ed25519 key (OpenZeppelin verifier), ${result.mlDsaRuleId} = ML-DSA-65 key (Bellwether verifier)`);
  console.log(`  refused   ${result.negativeChecks.length} invalid authorizations, each in simulation`);
  console.log('');
  console.log(summaryTable(result.rows));
  console.log('');
  console.log('Fees are what the network charged, in stroops (1 XLM = 10,000,000 stroops).');
  console.log('Instructions are the budget declared from the enforcing simulation, not a measurement.');
  console.log(`Done in ${seconds} s.`);
} catch (e) {
  console.log('');
  if (e instanceof VerifierBuildError) {
    console.error(`FAILED: ${e.message}`);
  } else {
    console.error('FAILED:', e instanceof Error ? (e.stack ?? e.message) : e);
  }
  process.exitCode = 1;
}
