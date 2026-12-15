import { useEffect, useRef } from 'react';
import { EXPLORER_TX } from '../config';
import { bytes, groupDigits, seconds, stroopsToXlm } from '../format';
import type { LiveTxs, StepId, StepState } from '../ledger';
import { drawMark, refuseMark } from '../motion';
import { SIG_SCALE } from '../sizes';
import { STEP_COPY } from '../steps';
import type { Refusal, StepResult, TxRecord } from '../types';
import { ConfirmedMark, ConfirmStamp, RefusedMark, RefuseStamp } from './Mark';
import { CountUp, SizeBar } from './Motion';

const STATUS_WORD: Record<StepState['status'], string> = {
  locked: 'Waiting for the step above',
  ready: 'Ready',
  running: 'Running',
  done: 'Done',
  failed: 'Stopped',
};

const fmtStroops = (n: number) => `${groupDigits(n)} stroops`;
const fmtXlm = (n: number) => `${stroopsToXlm(BigInt(n))} XLM`;

/**
 * One ledger entry. Upcoming entries are quiet; the running one is the stage,
 * with each transaction stamped as it confirms; finished ones condense to a
 * line of stamps and totals, with the details one click away.
 */
export function Entry(props: { id: StepId; index: number; state: StepState; canRun: boolean; onRun: (id: StepId) => void }) {
  const { id, index, state } = props;
  const copy = STEP_COPY[id];
  const titleId = `entry-${id}-title`;
  const finished = state.status === 'done' || state.status === 'failed';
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
        {state.status !== 'done' && <p className="entry-about">{copy.about}</p>}

        <div className="entry-action">
          {state.status !== 'done' && state.status !== 'running' && (
            <button type="button" className="btn" onClick={() => props.onRun(id)} disabled={!props.canRun} aria-describedby={`entry-${id}-status`}>
              {state.status === 'failed' ? 'Run step again' : 'Run step'}
            </button>
          )}
          <p className="entry-status" id={`entry-${id}-status`} role="status" aria-live="polite">
            <span className="status-word">{STATUS_WORD[state.status]}</span>
            {state.status === 'running' && state.phase !== undefined && <span className="status-phase">{state.phase}</span>}
            {state.status === 'done' && state.result !== undefined && <span className="status-phase">in {seconds(state.result.elapsedMs)}</span>}
          </p>
        </div>

        {state.status === 'running' && state.live !== undefined && <Live live={state.live} />}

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

        {finished && state.result !== undefined && <Summary result={state.result} />}
        {finished && state.result !== undefined && state.result.refusals.length > 0 && <Refusals refusals={state.result.refusals} />}

        {state.status === 'done' && (
          <p className="entry-verified">
            <span className="verified-label">What the chain just verified.</span> {copy.verified}
          </p>
        )}

        {finished && state.result !== undefined && (
          <details className="entry-details" open={state.status === 'failed'}>
            <summary>
              <span className="details-open">Show</span>
              <span className="details-close">Hide</span> what happened, step by step
            </summary>
            {state.status === 'done' && <p className="entry-about entry-about-done">{copy.about}</p>}
            <Result result={state.result} />
          </details>
        )}
      </div>
    </li>
  );
}

/** The stamps of a finished entry, drawn in order: confirmations, then refusals. */
function Summary({ result }: { result: StepResult }) {
  const stamps = useRef<(SVGSVGElement | null)[]>([]);
  const n = result.txs.length;
  useEffect(() => {
    stamps.current.forEach((el, i) => (i < n ? drawMark(el, i * 160) : refuseMark(el, i * 160)));
  }, [n]);
  const fees = result.txs.reduce((s, t) => s + t.feeCharged, 0n);
  return (
    <div className="summary">
      <p className="stamps" aria-hidden="true">
        {result.txs.map((t, i) => (
          <ConfirmStamp key={t.hash} svgRef={(el) => void (stamps.current[i] = el)} />
        ))}
        {result.refusals.map((r, i) => (
          <RefuseStamp key={r.label} svgRef={(el) => void (stamps.current[n + i] = el)} />
        ))}
      </p>
      <p className="summary-line">
        {n > 0 && (
          <span>
            {n} {n === 1 ? 'transaction' : 'transactions'} confirmed, <CountUp className="num" value={Number(fees)} format={fmtXlm} delay={200} /> in fees
          </span>
        )}
        {result.refusals.length > 0 && (
          <span className="summary-refused">
            {result.refusals.length} refused by testnet, as required
          </span>
        )}
        {n === 0 && result.refusals.length === 0 && <span>{result.checks.length} checks read from testnet</span>}
      </p>
    </div>
  );
}

/** The running step's transactions, stamped as each one confirms. */
function Live({ live }: { live: LiveTxs }) {
  return (
    <ol className="live" aria-label="Transactions of this step so far">
      {live.confirmed.map((tx) => (
        <LiveTx key={tx.hash} tx={tx} />
      ))}
      {live.pending !== undefined && !live.confirmed.some((t) => t.hash === live.pending!.hash) && (
        <li className="live-tx is-pending" key={live.pending.hash}>
          <span className="live-dot" aria-hidden="true" />
          <span className="live-label">{live.pending.label}</span>
          <span className="live-meta">
            submitted as <code>{live.pending.hash.slice(0, 8)}…</code>, waiting for the ledger to close
          </span>
        </li>
      )}
    </ol>
  );
}

function LiveTx({ tx }: { tx: TxRecord }) {
  const stamp = useRef<SVGSVGElement | null>(null);
  useEffect(() => drawMark(stamp.current), []);
  return (
    <li className="live-tx">
      <ConfirmStamp svgRef={(el) => void (stamp.current = el)} />
      <span className="live-label">{tx.label}</span>
      <span className="live-meta">
        confirmed, <code>{tx.hash.slice(0, 8)}…</code>, fee <CountUp className="num" value={Number(tx.feeCharged)} format={fmtStroops} />
        {tx.sigBytes !== null && <>, signature data {bytes(tx.sigBytes)}</>}
      </span>
      {tx.sigBytes !== null && <SizeBar bytes={tx.sigBytes} max={SIG_SCALE} label={`Signature data ${bytes(tx.sigBytes)}, to scale`} />}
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
                    {tx.rentFeeCharged !== undefined && tx.rentFeeCharged > 0n && <span className="dd-sub">of which rent {groupDigits(tx.rentFeeCharged)}</span>}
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
                        <SizeBar bytes={tx.sigBytes} max={SIG_SCALE} label={`${bytes(tx.sigBytes)} of signature data, to scale`} />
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

function Refusals({ refusals }: { refusals: readonly Refusal[] }) {
  return (
    <ul className="refusals">
      {refusals.map((r) => (
        <RefusalItem key={r.label} r={r} />
      ))}
      <li className="refusal-note">
        Each was signed for real and checked by the testnet RPC with the account’s authorization enforced. Nothing was sent, so no fee was paid.
      </li>
    </ul>
  );
}

function RefusalItem({ r }: { r: Refusal }) {
  return (
    <li className="refusal">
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
  );
}
