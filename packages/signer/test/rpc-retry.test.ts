import { Keypair, Networks, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { AccountNotFoundError, isTransientError, loadAccount, SimulationError, simulateRead, type Network } from '../src/index.js';

const CONTRACT = 'CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4';

function httpError(status: number): Error {
  return Object.assign(new Error(`Request failed with status code ${status}`), { response: { status } });
}

describe('isTransientError', () => {
  it('accepts transport failures', () => {
    expect(isTransientError(new TypeError('fetch failed'))).toBe(true);
    expect(isTransientError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isTransientError(new TypeError('Load failed'))).toBe(true);
    expect(isTransientError(new Error('timeout of 30000ms exceeded'))).toBe(true);
    expect(isTransientError(Object.assign(new Error('read'), { code: 'ECONNRESET' }))).toBe(true);
    expect(isTransientError(Object.assign(new TypeError('x'), { cause: { code: 'UND_ERR_SOCKET' } }))).toBe(true);
    expect(isTransientError(httpError(503))).toBe(true);
    expect(isTransientError(httpError(429))).toBe(true);
  });

  it('rejects request and contract errors', () => {
    expect(isTransientError(httpError(400))).toBe(false);
    expect(isTransientError(httpError(404))).toBe(false);
    expect(isTransientError({ code: 404 })).toBe(false);
    expect(isTransientError({ code: -32602, message: 'invalid params' })).toBe(false);
    expect(isTransientError(new SimulationError('enforce', 'HostError: Error(Contract, #3002)'))).toBe(false);
    expect(isTransientError(new Error('transaction failed: txFailed'))).toBe(false);
    expect(isTransientError('fetch failed')).toBe(false);
    expect(isTransientError(undefined)).toBe(false);
  });
});

/** A server whose methods fail with the given errors first, then answer. */
function fakeNetwork(script: { getAccount: unknown[]; simulate: unknown[] }, accountExists = true) {
  const source = Keypair.random();
  const calls = { getAccount: 0, simulate: 0 };
  const next = async (queue: unknown[], answer: () => unknown) => {
    const e = queue.shift();
    if (e !== undefined) throw e;
    return answer();
  };
  const server = {
    getLedgerEntries: () =>
      (calls.getAccount++,
      next(script.getAccount, () => ({ latestLedger: 1, entries: accountExists ? [{ val: { type: 'account', value: { seqNum: 41n } } }] : [] }))),
    simulateTransaction: () =>
      (calls.simulate++,
      next(script.simulate, () => ({
        id: '1',
        latestLedger: 1,
        events: [],
        _parsed: true,
        transactionData: {},
        minResourceFee: '0',
        result: { auth: [], retval: xdr.ScVal.scvU32(7) },
      }))),
  } as unknown as rpc.Server;
  const network: Network = { server, networkPassphrase: Networks.TESTNET, retry: { sleep: async () => {} } };
  return { network, source, calls };
}

describe('RPC calls retry transport errors only', () => {
  it('retries a reset connection and a 503, then succeeds', async () => {
    const f = fakeNetwork({ getAccount: [new TypeError('fetch failed')], simulate: [httpError(503)] });
    const value = await simulateRead(f.network, f.source.publicKey(), CONTRACT, 'get', []);
    expect(scValToNative(value)).toBe(7);
    expect(f.calls).toEqual({ getAccount: 2, simulate: 2 });
  });

  it('does not retry a request error', async () => {
    const f = fakeNetwork({ getAccount: [httpError(400)], simulate: [] });
    await expect(simulateRead(f.network, f.source.publicKey(), CONTRACT, 'get', [])).rejects.toThrow('status code 400');
    expect(f.calls.getAccount).toBe(1);
  });

  it('gives up after four attempts', async () => {
    const reset = () => Object.assign(new Error('socket'), { code: 'ECONNRESET' });
    const f = fakeNetwork({ getAccount: [reset(), reset(), reset(), reset()], simulate: [] });
    await expect(simulateRead(f.network, f.source.publicKey(), CONTRACT, 'get', [])).rejects.toThrow('socket');
    expect(f.calls.getAccount).toBe(4);
  });

  it('does not retry a failed simulation', async () => {
    const f = fakeNetwork({ getAccount: [], simulate: [] });
    (f.network.server as unknown as { simulateTransaction: () => Promise<unknown> }).simulateTransaction = async () => {
      f.calls.simulate++;
      return { id: '1', latestLedger: 1, events: [], _parsed: true, error: 'HostError: Error(Contract, #3000)' };
    };
    await expect(simulateRead(f.network, f.source.publicKey(), CONTRACT, 'get', [])).rejects.toBeInstanceOf(SimulationError);
    expect(f.calls.simulate).toBe(1);
  });
});

describe('loadAccount', () => {
  it('reads the sequence number', async () => {
    const f = fakeNetwork({ getAccount: [], simulate: [] });
    expect((await loadAccount(f.network, f.source.publicKey())).sequenceNumber()).toBe('41');
  });

  it('reports a missing account only when the RPC answered without it', async () => {
    const f = fakeNetwork({ getAccount: [], simulate: [] }, false);
    await expect(loadAccount(f.network, f.source.publicKey())).rejects.toBeInstanceOf(AccountNotFoundError);
  });

  it('rethrows a transport failure as itself, not as a missing account', async () => {
    const fail = () => new TypeError('Failed to fetch');
    const f = fakeNetwork({ getAccount: [fail(), fail(), fail(), fail()], simulate: [] });
    const err = await loadAccount(f.network, f.source.publicKey()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TypeError);
    expect(err).not.toBeInstanceOf(AccountNotFoundError);
    expect(isTransientError(err)).toBe(true);
    expect(f.calls.getAccount).toBe(4);
  });
});
