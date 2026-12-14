import costsMarkdown from '../../../../docs/costs.md?raw';
import { parseCostsMarkdown } from '../costs';
import { bytes, groupDigits } from '../format';

const COSTS = parseCostsMarkdown(costsMarkdown);

/**
 * The parts of the story this page does not run: the issuer scenario and the
 * cost table. Both come from the CLI walkthrough, and are labelled as such.
 */
export function Measured() {
  return (
    <section className="measured" aria-labelledby="measured-title">
      <h2 id="measured-title" className="section-title">
        Measured elsewhere: <em>by the command-line walkthrough</em>
      </h2>
      <p className="measured-lede">
        Two more parts of the story run in <code>pnpm demo</code>, not on this page. The numbers below were not produced by this page. They are
        the table <code>pnpm costs</code> wrote to <code>docs/costs.md</code> on Stellar testnet on {COSTS.date} (UTC), at commit{' '}
        <code>{COSTS.commit.slice(0, 7)}</code>.
      </p>

      <h3 className="measured-sub">What each signing mode costs</h3>
      <p className="table-hint">The table scrolls sideways.</p>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Cost table, scrolls sideways on small screens">
        <table className="costs">
          <caption className="visually-hidden">
            Fees for a 1 XLM transfer out of a smart account, by signing mode, measured by pnpm costs on {COSTS.date}
          </caption>
          <thead>
            <tr>
              <th scope="col">Signing mode</th>
              <th scope="col">Signature data</th>
              <th scope="col">Transaction</th>
              <th scope="col">Fee, steady</th>
              <th scope="col">Fee, first use</th>
            </tr>
          </thead>
          <tbody>
            {COSTS.rows.map((r) => (
              <tr key={r.mode}>
                <th scope="row">{r.mode}</th>
                <td>{bytes(r.sigDataBytes)}</td>
                <td>{bytes(r.txBytes)}</td>
                <td>{groupDigits(r.feeSteady)}</td>
                <td>{groupDigits(r.feeFirstUse)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="measured-note">
        Fees in stroops (10,000,000 stroops = 1 XLM). “Steady” is the second identical transfer. Most of a first-use fee is rent: the account
        extends the storage of a rule and its signers the first time it reads them. The fees this page shows above are what the network charged
        in your own run.
      </p>

      <h3 className="measured-sub">An issuer hands its admin rights to the ML-DSA key</h3>
      <ol className="issuer">
        <li>A new asset issuer enables revocation and clawback, a holder opens a trustline, and the asset’s Stellar Asset Contract is deployed.</li>
        <li>The issuer makes account A, whose only rule is now the ML-DSA key, the contract’s admin.</li>
        <li>The issuer locks its own classic account (master weight 0). A classic payment from it is then rejected by the network.</li>
        <li>Account A mints, freezes, unfreezes and claws back, each call authorized by the ML-DSA key alone.</li>
      </ol>
      <p className="measured-note">
        Run it yourself with <code>pnpm install && pnpm demo</code> (Node 22.12 or later, Rust and the Stellar CLI; see the README). It
        prints every transaction with its explorer link and the holder’s balance after each admin call.
      </p>
    </section>
  );
}
