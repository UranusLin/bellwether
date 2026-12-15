import { useEffect, useRef, useState } from 'react';
import { EXPLORER_CONTRACT } from '../config';
import { groupDigits, shorten, stroopsToXlm, xlm } from '../format';
import { STEP_IDS, type LedgerState } from '../ledger';
import { growIn, strike } from '../motion';
import type { AccountFacts, Rule, RuleSigner, SessionFacts } from '../types';
import { CountUp } from './Motion';

const fmtXlm = (n: number) => `${stroopsToXlm(BigInt(n))} XLM`;

/**
 * Accounts A and B as the chain last reported them: their rules, which key
 * sits on which rule, and A's balance. A rule this page read earlier and no
 * longer finds is shown struck through, as removed.
 */
export function AccountDiagram({ facts, ledger }: { facts: SessionFacts | undefined; ledger: LedgerState }) {
  const fees = STEP_IDS.flatMap((id) => ledger.steps[id].result?.txs ?? ledger.steps[id].live?.confirmed ?? []).reduce((s, t) => s + t.feeCharged, 0n);
  const txCount = STEP_IDS.reduce((n, id) => n + (ledger.steps[id].result?.txs ?? ledger.steps[id].live?.confirmed ?? []).length, 0);
  return (
    <section className="accounts" aria-labelledby="accounts-title">
      <h2 className="accounts-title" id="accounts-title">
        The accounts, as read from the chain
      </h2>
      <AccountCard name="Account A" account={facts?.accountA} empty="Created in step 1." />
      <AccountCard name="Account B" account={facts?.accountB} empty="Created in step 6, for hybrid mode." />
      <p className="accounts-fees">
        <span className="accounts-fees-label">Fees paid by this session</span>
        {txCount === 0 ? (
          <span className="num">none yet</span>
        ) : (
          <span className="num">
            <CountUp value={Number(fees)} format={fmtXlm} />{' '}
            <span className="accounts-fees-count">
              over {txCount} {txCount === 1 ? 'transaction' : 'transactions'}
            </span>
          </span>
        )}
      </p>
    </section>
  );
}

function AccountCard({ name, account, empty }: { name: string; account: AccountFacts | undefined; empty: string }) {
  const removed = useRemovedRules(account);
  const kind = account?.rules.length === 1 && account.rules[0]!.signers.length === 1 && account.rules[0]!.signers[0]!.kind === 'ML-DSA-65' ? 'pq-only' : undefined;
  return (
    <div className="acct" data-state={account === undefined ? 'empty' : (kind ?? 'live')}>
      <div className="acct-head">
        <h3 className="acct-name">{name}</h3>
        {account?.balanceStroops !== undefined && (
          <span className="acct-balance num">
            <span className="visually-hidden">balance </span>
            {xlm(account.balanceStroops)} XLM
          </span>
        )}
      </div>
      {account === undefined ? (
        <p className="acct-empty">{empty}</p>
      ) : (
        <>
          <a className="id acct-addr" href={`${EXPLORER_CONTRACT}${account.address}`} target="_blank" rel="noreferrer" title={account.address}>
            {shorten(account.address, 8, 6)}
            <span className="visually-hidden"> (full address {account.address}; opens stellar.expert in a new tab)</span>
          </a>
          {account.rules.length === 0 ? (
            <p className="acct-empty">No rules read yet.</p>
          ) : (
            <ul className="rules" aria-label={`${name} rules, read from the chain`}>
              {account.rules.map((r) => (
                <RuleRow key={r.id} rule={r} />
              ))}
              {removed.map((r) => (
                <RemovedRule key={`gone-${r.id}`} rule={r} />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

/** Rules seen earlier on this account that the chain no longer reports. */
function useRemovedRules(account: AccountFacts | undefined): Rule[] {
  const [seen, setSeen] = useState<{ address: string; rules: Rule[] } | undefined>();
  useEffect(() => {
    if (account === undefined) {
      setSeen(undefined);
      return;
    }
    setSeen((prev) => {
      const earlier = prev?.address === account.address ? prev.rules : [];
      const merged = [...earlier.filter((r) => !account.rules.some((x) => x.id === r.id)), ...account.rules];
      return { address: account.address, rules: merged.sort((a, b) => a.id - b.id) };
    });
  }, [account]);
  if (account === undefined || seen?.address !== account.address) return [];
  return seen.rules.filter((r) => !account.rules.some((x) => x.id === r.id));
}

function ruleKind(rule: Rule): 'classical' | 'pq' | 'hybrid' {
  if (rule.signers.length > 1) return 'hybrid';
  return rule.signers[0]?.kind === 'ML-DSA-65' ? 'pq' : 'classical';
}

function RuleRow({ rule }: { rule: Rule }) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => growIn(ref.current, 'y'), []);
  const kind = ruleKind(rule);
  return (
    <li className="rule" data-kind={kind} ref={ref}>
      <span className="rule-id">rule {rule.id}</span>
      <span className="rule-signers">
        {rule.signers.map((s, i) => (
          <SignerChip key={i} s={s} />
        ))}
        {kind === 'hybrid' && <span className="rule-note">both keys must sign</span>}
      </span>
    </li>
  );
}

function SignerChip({ s }: { s: RuleSigner }) {
  return (
    <span className={`signer signer-${s.kind === 'ML-DSA-65' ? 'pq' : 'classic'}`}>
      {s.kind}
      <span className="signer-label"> · {s.label}</span>
      {s.keyData !== undefined && (
        <span className="signer-keydata" title={s.keyData}>
          <span className="visually-hidden">, stores {s.keyDataBytes} bytes of key data: </span>
          <span aria-hidden="true">
            stores {groupDigits(s.keyDataBytes)} B{' '}
          </span>
          <code>{s.keyData.slice(0, 12)}…</code>
        </span>
      )}
    </span>
  );
}

function RemovedRule({ rule }: { rule: Rule }) {
  const line = useRef<HTMLSpanElement>(null);
  useEffect(() => strike(line.current), []);
  return (
    <li className="rule-gone">
      <span className="rule-id">
        <span className="gone-struck">
          rule {rule.id}
          <span className="rule-strike" ref={line} aria-hidden="true" />
        </span>
      </span>
      <span className="rule-signers">
        <span className="gone-struck">{rule.signers.map((s) => s.kind).join(' + ')}</span>
        <span className="rule-note">Removed: the chain no longer reports this rule.</span>
      </span>
    </li>
  );
}
