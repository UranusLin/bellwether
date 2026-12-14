import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { ByteScale } from './components/ByteScale';
import { Entry } from './components/Entry';
import { BellMark } from './components/Mark';
import { Measured } from './components/Measured';
import { SessionPanel } from './components/SessionPanel';
import { LINKS } from './config';
import { allDone, canRun, initialLedger, isBusy, ledgerReducer, STEP_IDS, type StepId } from './ledger';
import type { SessionFacts } from './types';

type Engine = typeof import('./engine/session');
type Session = InstanceType<Engine['Session']>;

export function App() {
  const [ledger, dispatch] = useReducer(ledgerReducer, undefined, initialLedger);
  const [facts, setFacts] = useState<SessionFacts>();
  const [unavailable, setUnavailable] = useState<string>();
  const engine = useRef<Engine | null>(null);
  const session = useRef<Session | null>(null);
  /** Bumped by "Start over": results from an older session are dropped. */
  const generation = useRef(0);
  /** One step at a time, across "Run step" and "Run all". */
  const busy = useRef(false);
  /** Aborts the running step; "Start over" uses it. */
  const abort = useRef<AbortController | null>(null);

  // Load the signer code after first paint and make the session's keys
  // (no network calls). The ref guard keeps StrictMode's second effect run
  // from making a second session.
  useEffect(() => {
    let live = true;
    const hasWebCrypto = typeof globalThis.crypto?.getRandomValues === 'function';
    if (!hasWebCrypto) {
      setUnavailable(
        'This browser does not offer the Web Crypto API, which the page needs to make keys. Use a current version of Chrome, Safari or Firefox.',
      );
      return;
    }
    import('./engine/session')
      .then((e) => {
        if (!live) return;
        engine.current = e;
        session.current ??= new e.Session();
        setFacts(session.current.facts());
      })
      .catch((e: unknown) => live && setUnavailable(`The page could not load its signer code: ${String(e)}. Reload to try again.`));
    return () => {
      live = false;
    };
  }, []);

  const runStep = useCallback(async (id: StepId): Promise<boolean> => {
    const s = session.current;
    const e = engine.current;
    if (s === null || e === null || busy.current) return false;
    busy.current = true;
    const controller = new AbortController();
    abort.current = controller;
    const gen = generation.current;
    const stale = () => gen !== generation.current;
    dispatch({ type: 'start', id });
    try {
      const result = await s.run(id, (phase) => !stale() && dispatch({ type: 'phase', id, text: phase.text }), controller.signal);
      if (stale()) return false;
      dispatch({ type: 'succeed', id, result });
      return true;
    } catch (err) {
      if (stale()) return false;
      dispatch(
        err instanceof e.StepFailure
          ? { type: 'fail', id, error: err.message, partial: err.partial }
          : { type: 'fail', id, error: e.describeError(err) },
      );
      return false;
    } finally {
      if (!stale()) {
        setFacts(s.facts());
        busy.current = false;
      }
    }
  }, []);

  const ledgerRef = useRef(ledger);
  ledgerRef.current = ledger;

  const runAll = useCallback(async () => {
    const gen = generation.current;
    dispatch({ type: 'runAll', on: true });
    for (const id of STEP_IDS) {
      if (gen !== generation.current) return;
      if (ledgerRef.current.steps[id].status === 'done') continue;
      if (!(await runStep(id))) break;
    }
    if (gen === generation.current) dispatch({ type: 'runAll', on: false });
  }, [runStep]);

  const startOver = useCallback(() => {
    // Stop the running step before its next network call. A transaction it
    // already submitted may still land; it belongs to the old session.
    abort.current?.abort();
    abort.current = null;
    generation.current += 1;
    busy.current = false;
    dispatch({ type: 'reset' });
    if (engine.current !== null) {
      session.current = new engine.current.Session();
      setFacts(session.current.facts());
    }
  }, []);

  const ready = facts !== undefined && unavailable === undefined;
  const running = isBusy(ledger);
  const finished = allDone(ledger);
  // While a step runs, a reload or close would drop the session mid-transaction: ask first.
  useEffect(() => {
    if (!running) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [running]);

  const started = STEP_IDS.some((id) => ledger.steps[id].status !== 'locked' && ledger.steps[id].status !== 'ready') || ledger.runningAll;

  return (
    <div className="page">
      <a className="skip" href="#ledger">
        Skip to the steps
      </a>
      <header className="masthead">
        <p className="wordmark">
          <BellMark /> <span>Bellwether</span>
        </p>
        <p className="masthead-line">
          <span>Stellar testnet only.</span> <span>Keys live in this page’s memory.</span>{' '}
          <span>Nothing here is mocked: every transaction is real and every refusal comes from testnet.</span>
        </p>
      </header>

      <main>
        <section className="lede" aria-labelledby="lede-title">
          <BellMark size={44} />
          <h1 id="lede-title" className="lede-title">
            Some keys must stay safe for decades. Today’s signatures may not.
          </h1>
          <p className="lede-problem">
            The admin key of a tokenized fund may have to stay safe for decades, but the ed25519 signatures that protect it today could be
            forged once a large enough quantum computer exists.
          </p>
          <p className="lede-product">
            Bellwether lets an existing Stellar smart account add a post-quantum ML-DSA key in one transaction, then retire the old key when it is
            ready, without moving its funds.
          </p>
        </section>

        <ByteScale />

        <div className="workbench">
          <SessionPanel facts={facts} unavailable={unavailable} />

          <section className="ledger" id="ledger" aria-labelledby="ledger-title" tabIndex={-1}>
            <div className="ledger-head">
              <h2 id="ledger-title" className="section-title">
                The ledger
              </h2>
              <p className="ledger-lede">
                Seven entries, run from this page in order. Every entry except 4 sends real testnet transactions; entry 4 asks testnet to
                check two signed payments that must fail. A full run takes about one and a half
                to two minutes, most of it waiting for ledgers to close.
              </p>
              <div className="ledger-controls">
                <button type="button" className="btn btn-primary" onClick={() => void runAll()} disabled={!ready || running || finished || ledger.runningAll}>
                  {ledger.runningAll ? 'Running all steps…' : finished ? 'All steps done' : started ? 'Run the remaining steps' : 'Run all'}
                </button>
                <button type="button" className="btn btn-quiet" onClick={startOver} disabled={!ready || !started}>
                  Start over
                </button>
                <span className="controls-note">
                  Start over makes a new session with new keys and accounts. During a step it stops before the next network call; a
                  transaction already sent may still land.
                </span>
              </div>
            </div>

            <ol className="entries">
              {STEP_IDS.map((id, i) => (
                <Entry key={id} id={id} index={i} state={ledger.steps[id]} canRun={ready && canRun(ledger, id) && !ledger.runningAll} onRun={(s) => void runStep(s)} />
              ))}
            </ol>

            {finished && (
              <p className="ledger-done" role="status">
                All seven steps are done. Account A now answers only to its ML-DSA key, and account B only to both of its keys together.
              </p>
            )}

            <aside className="honesty" aria-labelledby="honesty-title">
              <h3 id="honesty-title" className="honesty-title">
                Read before trusting
              </h3>
              <ul>
                <li>
                  <strong>Rotation is two transactions.</strong> Step 2 adds the ML-DSA rule and step 5 removes the classical one. Between them,
                  either key can act alone.
                </li>
                <li>
                  <strong>Hybrid mode uses a second account.</strong> On account A, a both-keys rule next to the single-key rules would not be
                  stronger, because either single-key rule could still be chosen. Account B keeps only the hybrid rule, so its classical-only rule is
                  removed first.
                </li>
                <li>
                  <strong>The outer transaction is still ed25519.</strong> The fee payer signs every envelope classically. Bellwether protects what
                  the smart account authorizes, not the account that submits the transaction.
                </li>
                <li>
                  <strong>Losing a key can lock the account.</strong> An account left with only a hybrid rule cannot act if either key is
                  lost, and OpenZeppelin’s account also lets you remove its last rule. Keep a recovery rule, or test the new key on a real
                  transaction, before you retire the old one.
                </li>
                <li>
                  <strong>Unaudited, testnet only.</strong> The verifier has not been audited.
                </li>
              </ul>
            </aside>
          </section>
        </div>

        <Measured />
      </main>

      <footer className="footer">
        <p>
          {[LINKS.repository, LINKS.hackathon].map((l, i) => (
            <span key={l.label}>
              {i > 0 && <span aria-hidden="true"> · </span>}
              <a href={l.url} target="_blank" rel="noreferrer">
                {l.label}
              </a>
            </span>
          ))}
        </p>
        <p className="muted">
          Bellwether is named for Stellar Protocol 30, “Bell” (
          <a href={LINKS.bell.url} target="_blank" rel="noreferrer">
            upgrade guide
          </a>
          ), which added ML-DSA verification to Soroban. MIT licensed.
        </p>
      </footer>
    </div>
  );
}
