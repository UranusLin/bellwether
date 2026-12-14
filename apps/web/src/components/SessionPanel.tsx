import { useId, useState } from 'react';
import { EXPLORER_ACCOUNT, EXPLORER_CONTRACT } from '../config';
import { bytes, shorten, xlm } from '../format';
import type { AccountFacts, SessionFacts } from '../types';

/** The session's public facts. Never shows a secret key: the engine does not expose any. */
export function SessionPanel({ facts, unavailable }: { facts: SessionFacts | undefined; unavailable: string | undefined }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <aside className="panel" aria-labelledby="panel-title" data-open={open}>
      <div className="panel-head">
        <h2 className="panel-title" id="panel-title">
          This session
        </h2>
        <button type="button" className="panel-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((o) => !o)}>
          {open ? 'Hide details' : 'Show details'}
        </button>
      </div>
      <div className="panel-body" id={bodyId}>
        <p className="panel-note">
          Keys are made in this page and kept in its memory only. Nothing is stored; reloading the page starts a new session with new keys.
        </p>
        {unavailable !== undefined ? (
          <p className="panel-note">{unavailable}</p>
        ) : facts === undefined ? (
          <p className="panel-note muted">Loading the signer…</p>
        ) : (
          <Facts facts={facts} />
        )}
      </div>
    </aside>
  );
}

function Facts({ facts }: { facts: SessionFacts }) {
  return (
    <>
      <dl className="facts">
        <Fact term="Fee payer" value={facts.feePayer} href={`${EXPLORER_ACCOUNT}${facts.feePayer}`} note="a throwaway testnet account, funded by Friendbot" />
        <Fact
          term="ML-DSA verifier"
          value={facts.verifier}
          href={facts.verifier === undefined ? undefined : `${EXPLORER_CONTRACT}${facts.verifier}`}
          note={facts.verifier === undefined ? 'deployed in step 0' : 'a fresh instance for this session'}
        />
        <Fact term="Verifier code" value={facts.verifierWasmHash} note={facts.verifierCode === undefined ? 'SHA-256 of the Wasm in this page' : `SHA-256; ${facts.verifierCode} on testnet`} />
        <Fact term="Account code" value={facts.accountWasmHash} note="OpenZeppelin v0.8.0 smart account, as deployed on testnet" />
        <Fact term="ed25519 verifier" value={facts.ed25519Verifier} href={`${EXPLORER_CONTRACT}${facts.ed25519Verifier}`} note="OpenZeppelin, existing instance" />
      </dl>

      <Account name="Account A" account={facts.accountA} empty="created in step 1" />
      <Account name="Account B" account={facts.accountB} empty="created in step 6, for hybrid mode" />

      <h3 className="panel-sub">Key sizes</h3>
      <table className="sizes">
        <thead>
          <tr>
            <th scope="col">
              <span className="visually-hidden">Key</span>
            </th>
            <th scope="col">Public key</th>
            <th scope="col">Signature</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">ed25519</th>
            <td>{bytes(facts.keys.ed25519PublicKey)}</td>
            <td>{bytes(facts.keys.ed25519Signature)}</td>
          </tr>
          <tr>
            <th scope="row">ML-DSA-65</th>
            <td>{bytes(facts.keys.mlDsaPublicKey)}</td>
            <td>{bytes(facts.keys.mlDsaSignature)}</td>
          </tr>
        </tbody>
      </table>
      <p className="panel-note muted">The account stores {facts.keys.mlDsaKeyData} bytes for an ML-DSA key: its parameter-set tag and the SHA-256 of the public key.</p>
    </>
  );
}

function Fact({ term, value, href, note }: { term: string; value: string | undefined; href?: string | undefined; note: string }) {
  return (
    <div className="fact">
      <dt>{term}</dt>
      <dd>
        {value === undefined ? (
          <span className="muted">not yet</span>
        ) : href !== undefined ? (
          <a className="id" href={href} target="_blank" rel="noreferrer" title={value}>
            {shorten(value, 10, 6)}
            <span className="visually-hidden"> (full id {value}; opens stellar.expert in a new tab)</span>
          </a>
        ) : (
          <span className="id" title={value}>
            {shorten(value, 10, 6)}
          </span>
        )}
        <span className="fact-note">{note}</span>
      </dd>
    </div>
  );
}

function Account({ name, account, empty }: { name: string; account: AccountFacts | undefined; empty: string }) {
  return (
    <section className="account" aria-label={name}>
      <h3 className="panel-sub">
        {name}
        {account?.balanceStroops !== undefined && <span className="account-balance">{xlm(account.balanceStroops)} XLM</span>}
      </h3>
      {account === undefined ? (
        <p className="muted panel-note">{empty}</p>
      ) : (
        <>
          <a className="id" href={`${EXPLORER_CONTRACT}${account.address}`} target="_blank" rel="noreferrer" title={account.address}>
            {shorten(account.address, 10, 6)}
            <span className="visually-hidden"> (full address {account.address}; opens stellar.expert in a new tab)</span>
          </a>
          {account.rules.length === 0 ? (
            <p className="muted panel-note">no rules read yet</p>
          ) : (
            <ul className="rules" aria-label={`${name} rules, read from the chain`}>
              {account.rules.map((r) => (
                <li key={r.id} className="rule">
                  <span className="rule-id">rule {r.id}</span>
                  <span className="rule-signers">
                    {r.signers.map((s, i) => (
                      <span key={i} className={`signer signer-${s.kind === 'ML-DSA-65' ? 'pq' : 'classic'}`}>
                        {s.kind}
                        <span className="signer-label"> · {s.label}</span>
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
