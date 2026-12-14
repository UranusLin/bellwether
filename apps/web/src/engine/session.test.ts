import { describe, expect, it } from 'vitest';
import { FakeRpc } from './fake-rpc';
import { describeError, FriendbotRateLimited, Session, SessionBusy, StepFailure } from './session';

/** A fake RPC whose Friendbot answers only when told to, and which counts later calls. */
function rig() {
  const rpc = new FakeRpc() as FakeRpc & Record<string, unknown>;
  let release!: () => void;
  const funded = new Promise<void>((r) => (release = r));
  const calls = { fund: 0, wasm: 0 };
  rpc.fundAddress = async () => {
    calls.fund++;
    await funded;
    return { status: 'SUCCESS' };
  };
  rpc.getContractWasmByHash = async () => {
    calls.wasm++;
    throw new Error('stop here');
  };
  return { rpc, calls, release };
}

describe('Session', () => {
  it('refuses a second step while one is running (a double click runs it once)', async () => {
    const { rpc, calls, release } = rig();
    const session = new Session({ network: rpc.network });
    const first = session.run('setup', () => {});
    expect(session.busy).toBe(true);
    await expect(session.run('setup', () => {})).rejects.toBeInstanceOf(SessionBusy);
    release();
    await expect(first).rejects.toBeInstanceOf(StepFailure);
    expect(calls.fund).toBe(1);
    expect(session.busy).toBe(false);
  });

  it('makes no further network call after it is aborted', async () => {
    const { rpc, calls, release } = rig();
    const session = new Session({ network: rpc.network });
    const controller = new AbortController();
    const run = session.run('setup', () => {}, controller.signal);
    controller.abort(); // "Start over" while Friendbot is answering
    release();
    const failure = (await run.catch((e: unknown) => e)) as StepFailure;
    expect(failure).toBeInstanceOf(StepFailure);
    expect(failure.aborted).toBe(true);
    expect(calls.fund).toBe(1); // the call in flight finished
    expect(calls.wasm).toBe(0); // nothing after it
  });

  it('says plainly when Friendbot is rate-limiting, after waiting with a status', async () => {
    const rpc = new FakeRpc() as FakeRpc & Record<string, unknown>;
    let attempts = 0;
    rpc.fundAddress = async () => {
      attempts++;
      throw Object.assign(new Error('Request failed with status code 429'), { response: { status: 429 } });
    };
    rpc.getLedgerEntries = async () => ({ latestLedger: 1, entries: [] }); // the account was not created
    const waits: number[] = [];
    const session = new Session({ network: rpc.network, sleep: async (ms) => void waits.push(ms) });
    const phases: string[] = [];
    const failure = (await session.run('setup', (p) => phases.push(p.text)).catch((e: unknown) => e)) as StepFailure;
    expect(failure.message).toBe(new FriendbotRateLimited().message);
    expect(attempts).toBe(4);
    expect(waits).toEqual([4000, 8000, 16000]);
    expect(phases.filter((t) => t.startsWith('Waiting for Friendbot'))).toHaveLength(3);
  });
});

describe('describeError', () => {
  it('names a connection failure as one', () => {
    expect(describeError(new TypeError('Failed to fetch'))).toMatch(/^Could not reach Stellar testnet/);
    expect(describeError(Object.assign(new Error('Request failed with status code 503'), { response: { status: 503 } }))).toMatch(
      /^Could not reach Stellar testnet/,
    );
  });

  it('names Friendbot rate-limiting only for Friendbot', () => {
    expect(describeError(new FriendbotRateLimited())).toBe('Friendbot is rate-limiting new accounts; wait a minute and try again.');
    expect(describeError(Object.assign(new Error('Request failed with status code 429'), { response: { status: 429 } }))).toMatch(
      /^Could not reach Stellar testnet/,
    );
  });
});
