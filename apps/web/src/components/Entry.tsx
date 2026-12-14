import { EXPLORER_TX } from '../config';
import { bytes, groupDigits, seconds, stroopsToXlm } from '../format';
import type { StepId, StepState } from '../ledger';
import { STEP_COPY } from '../steps';
import type { StepResult } from '../types';
import { ConfirmedMark, RefusedMark } from './Mark';

const STATUS_WORD: Record<StepState['status'], string> = {
  locked: 'Waiting for the step above',
  ready: 'Ready',
  running: 'Running',
  done: 'Done',
  failed: 'Stopped',
};

export function Entry(props: {
  id: StepId;
  index: number;
  state: StepState;
  canRun: boolean;
  onRun: (id: StepId) => void;
}) {
  const { id, index, state } = props;
  const copy = STEP_COPY[id];
  const titleId = `entry-${id}-title`;
  return (
    <li className="entry" data-status={state.status} aria-labelledby={titleId}>
      <div className="entry-num" aria-hidden="true">
        {index}
      </div>
      <div className="entry-body">
        <h3 className="entry-title" id={titleId}>
          <span className="visually-hidden">Step {index}: </span>
          {copy.title}
          <span className="strike" aria-hidden="true" />
        </h3>
        <p className="entry-about">{copy.about}</p>

        <div className="entry-action">
          <button
            type="button"
            className="btn"
            onClick={() => props.onRun(id)}
            disabled={!props.canRun}
            aria-describedby={`entry-${id}-status`}
          >
            {state.status === 'failed' ? 'Run step again' : state.status === 'done' ? 'Done' : 'Run step'}
          </button>
          <p className="entry-status" id={`entry-${id}-status`} role="status" aria-live="polite">
            <span className="status-word">{STATUS_WORD[state.status]}</span>
            {state.status === 'running' && state.phase !== undefined && <span className="status-phase">{state.phase}</span>}
            {state.status === 'done' && state.result !== undefined && <span className="status-phase">in {seconds(state.result.elapsedMs)}</span>}
          </p>
        </div>

        {state.status === 'failed' && state.error !== undefined && (
          <div className="entry-error" role="alert">
            <p className="error-head">The step stopped.</p>
            <p>{state.error}</p>
            <p className="error-hint">
              {state.result !== undefined && state.result.txs.length + state.result.checks.length > 0 ? 'What is listed below did happen on testnet. ' : ''}
              Running the step again continues from where it stopped.
            </p>
          </div>
        )}

        {state.result !== undefined && <Result result={state.result} />}

        {state.status === 'done' && (
          <p className="entry-verified">
            <span className="verified-label">What the chain just verified.</span> {copy.verified}
          </p>
        )}
      </div>
    </li>
  );
}

function Result({ result }: { result: StepResult }) {
  return (
    <div className="result">
      {result.txs.length > 0 && (
        <ol className="txs">
          {result.txs.map((tx) => (
            <li key={tx.hash} className="tx">
              <p className="tx-label">
                <ConfirmedMark /> {tx.label}
              </p>
              <a className="tx-hash" href={`${EXPLORER_TX}${tx.hash}`} target="_blank" rel="noreferrer">
                <span className="visually-hidden">Transaction </span>
                {tx.hash.slice(0, 16)}…{tx.hash.slice(-8)}
                <span className="visually-hidden"> on stellar.expert (opens in a new tab)</span>
              </a>
              <dl className="tx-facts">
                <div>
                  <dt>Fee charged</dt>
                  <dd>
                    {groupDigits(tx.feeCharged)} stroops
                    <span className="dd-sub">{stroopsToXlm(tx.feeCharged)} XLM</span>
                    {tx.rentFeeCharged !== undefined && tx.rentFeeCharged > 0n && (
                      <span className="dd-sub">of which rent {groupDigits(tx.rentFeeCharged)}</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Transaction size</dt>
                  <dd>{bytes(tx.envelopeBytes)}</dd>
                </div>
                <div>
                  <dt>Account signature</dt>
                  <dd>
                    {tx.sigBytes === null ? (
                      <span className="dd-sub">none; fee payer only</span>
                    ) : (
                      <>
                        {bytes(tx.sigBytes)}
                        <span className="dd-sub">by {tx.signedBy}</span>
                      </>
                    )}
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ol>
      )}

      {result.refusals.length > 0 && (
        <ul className="refusals">
          {result.refusals.map((r) => (
            <li key={r.label} className="refusal">
              <p className="refusal-label">
                <RefusedMark /> <span className="refused-word">Refused.</span> {r.label}
              </p>
              <p className="refusal-errors">
                {r.observed.map((o) => (
                  <code key={o}>{o}</code>
                ))}
                {r.name !== undefined && <span className="refusal-name">{r.name}</span>}
              </p>
            </li>
          ))}
          <li className="refusal-note">
            Each was signed for real and checked by the testnet RPC with the account’s authorization enforced. Nothing was sent, so no fee was paid.
          </li>
        </ul>
      )}

      {result.checks.length > 0 && (
        <ul className="checks">
          {result.checks.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
