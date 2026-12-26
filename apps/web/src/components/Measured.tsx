import { useEffect, useRef } from 'react';
import costData from '../../../../docs/costs.json';
import { growIn } from '../motion';
import type { CostData } from '../costs';
import { EXPLORER_TX } from '../config';
import { bytes, groupDigits } from '../format';

const COSTS: CostData = costData;

/**
 * The parts of the story this page does not run: the issuer scenario and the
 * cost tables. Both come from the CLI walkthrough, and are labelled as such.
 */
export function Measured() {
  const ed = COSTS.rows.find((r) => r.mode === 'ed25519');
  const ml = COSTS.rows.find((r) => r.mode === 'ML-DSA-65');
  return (
    <section className="measured" aria-labelledby="measured-title">
      <h2 id="measured-title" className="section-title">
        Measured by the command-line walkthrough
      </h2>
      <p className="measured-lede">
        Three more parts of the story run in <code>pnpm demo</code>, not on this page: the cost tables, the issuer scenario and a payment through Manatee Wallet’s verifier. The numbers below were not produced by this page. They are
        what <code>pnpm costs</code> measured on Stellar testnet on {COSTS.date} (UTC)
        {COSTS.commit === null ? ', at an unknown commit' : <>, at commit <code>{COSTS.commit.slice(0, 7)}</code></>}, and wrote to{' '}
        <code>docs/costs.md</code> and <code>docs/costs.json</code>; the page is built from that file.
      </p>

      <FeeBars />

      <h3 className="measured-sub">What each signing mode costs</h3>
      <p className="table-hint">The tables scroll sideways.</p>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Cost table, scrolls sideways on small screens">
        <table className="costs">
          <caption className="visually-hidden">Fees for a 1 XLM transfer out of a smart account, by signing mode, measured by pnpm costs on {COSTS.date}</caption>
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
                <td>{bytes(r.steady.txBytes)}</td>
                <td>
                  <a href={`${EXPLORER_TX}${r.steady.hash}`} target="_blank" rel="noreferrer">
                    {groupDigits(r.steady.feeCharged)}
                    <span className="visually-hidden"> (transaction on stellar.expert, opens in a new tab)</span>
                  </a>
                </td>
                <td>{groupDigits(r.first.feeCharged)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="measured-sub">Where a steady-state fee goes</h3>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Fee parts table, scrolls sideways on small screens">
        <table className="costs">
          <caption className="visually-hidden">The steady-state fee of each signing mode split into its parts, in stroops</caption>
          <thead>
            <tr>
              <th scope="col">Signing mode</th>
              <th scope="col">Tx size</th>
              <th scope="col">CPU</th>
              <th scope="col">Ledger</th>
              <th scope="col">Events</th>
              <th scope="col">Rent</th>
              <th scope="col">Inclusion</th>
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody>
            {COSTS.rows.map((r) => {
              const p = r.steady.parts;
              return (
                <tr key={r.mode}>
                  <th scope="row">{r.mode}</th>
                  <td>{groupDigits(p.txSize)}</td>
                  <td>{groupDigits(p.cpu)}</td>
                  <td>{groupDigits(p.ledgerEntries + p.ledgerBytes)}</td>
                  <td>{groupDigits(p.events)}</td>
                  <td>{groupDigits(p.rent)}</td>
                  <td>{groupDigits(p.inclusion)}</td>
                  <td>{groupDigits(r.steady.feeCharged)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="measured-note">
        Fees in stroops (10,000,000 stroops = 1 XLM). “Steady” is the second identical transfer.
        {ed !== undefined && ml !== undefined && (
          <>
            {' '}
            An ML-DSA-65 transfer costs {groupDigits(ml.steady.feeCharged - ed.steady.feeCharged)} stroops more than an ed25519 one; {groupDigits(ml.steady.parts.txSize - ed.steady.parts.txSize)} of that
            is the fee for the larger transaction, and {groupDigits(ml.steady.parts.cpu - ed.steady.parts.cpu)} for the extra CPU.
          </>
        )}{' '}
        The steady rent is the new temporary nonce entry every authorization writes. Most of a first-use fee is rent for extending the rule’s storage
        to 30 days. The fees shown in the steps above are what the network charged in your own run.
      </p>

      <h3 className="measured-sub">An issuer hands its admin rights to the ML-DSA key</h3>
      <ol className="issuer">
        <li>A new asset issuer enables revocation and clawback, a holder opens a trustline, and the asset’s Stellar Asset Contract is deployed.</li>
        <li>After account A has retired its classical key, the issuer makes account A, whose only rule is the ML-DSA key, the contract’s admin.</li>
        <li>Account A makes one harmless admin call, authorized by the ML-DSA key alone, to prove it controls the asset.</li>
        <li>Only then does the issuer lock its own classic account (master weight 0). A classic payment from it is rejected by the network.</li>
        <li>Account A mints, freezes, unfreezes and claws back, each call authorized by the ML-DSA key alone.</li>
      </ol>
      <p className="measured-note">
        The lock cannot be undone. This is a testnet demonstration that throws its keys away; do not copy it to mainnet as is. There, test the
        admin path first and keep a way to recover the admin account before locking an issuer.
      </p>
      <p className="measured-note">
        Run it yourself with <code>pnpm install && pnpm demo</code> (Node 22.12 or later, Rust and the Stellar CLI; see the README). It prints
        every transaction with its explorer link and the holder’s balance after each admin call.
      </p>
    </section>
  );
}

/** The steady-state fee of each signing mode, as bars on one linear scale. Drawn in full; they grow once when first seen. */
function FeeBars() {
  const ref = useRef<HTMLUListElement>(null);
  const max = Math.max(...COSTS.rows.map((r) => r.steady.feeCharged));
  useEffect(() => {
    const list = ref.current;
    if (list === null || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      list.querySelectorAll<HTMLElement>('.feebar-fill').forEach((el, i) => growIn(el, 'x', i * 110));
    }, { threshold: 0.5 });
    io.observe(list);
    return () => io.disconnect();
  }, []);
  return (
    <figure className="feebars" aria-labelledby="feebars-title">
      <h3 className="measured-sub" id="feebars-title">
        Steady-state fee for a 1 XLM transfer, to scale
      </h3>
      <ul className="feebars-list" ref={ref}>
        {COSTS.rows.map((r) => (
          <li key={r.mode} className="feebar">
            <span className="feebar-mode">{r.mode}</span>
            <span className="feebar-track" role="img" aria-label={`${r.mode}: ${groupDigits(r.steady.feeCharged)} stroops`}>
              <span className={`feebar-fill${r.mode === 'ed25519' ? ' is-classic' : ''}`} style={{ width: `${(r.steady.feeCharged / max) * 100}%` }} />
            </span>
            <span className="feebar-num">{groupDigits(r.steady.feeCharged)}</span>
          </li>
        ))}
      </ul>
      <figcaption className="measured-note">Stroops, from the table below; the bars share one linear scale starting at zero.</figcaption>
    </figure>
  );
}
