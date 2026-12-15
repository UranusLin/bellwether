import { Keypair, Operation } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import type { Phase } from '../types';
import { FakeRpc } from './fake-rpc';
import { Sender } from './sender';

const CONTRACT = 'CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4';
const op = () => Operation.invokeContractFunction({ contract: CONTRACT, function: 'ping', args: [] });
const noReport = () => {};
const live = () => new AbortController().signal;

/** A sender whose first submission never gets an answer through, as when the connection drops. */
async function failedFirstAttempt(now = () => Date.now()) {
  const rpc = new FakeRpc();
  const sender = new Sender(rpc.network, Keypair.random(), { now });
  rpc.sendScript = ['transport-error'];
  await expect(sender.send('pay:Pay 1 XLM', 'Pay 1 XLM', op(), [], noReport, live())).rejects.toThrow('Failed to fetch');
  expect(sender.isPending('pay:Pay 1 XLM')).toBe(true);
  const first = rpc.sent[0]!;
  expect(new Set(rpc.sent)).toEqual(new Set([first])); // retried, but always the same transaction
  return { rpc, sender, first };
}

describe('Sender: running a step again never applies an action twice', () => {
  it('reuses a transaction that landed although its answer was lost', async () => {
    const { rpc, sender, first } = await failedFirstAttempt();
    const sends = rpc.sent.length;
    rpc.txStatus.set(first, 'SUCCESS');
    const { record, sent } = await sender.send('pay:Pay 1 XLM', 'Pay 1 XLM', op(), [], noReport, live());
    expect(sent.hash).toBe(first);
    expect(record.feeCharged).toBe(1234n);
    expect(rpc.sent.length).toBe(sends); // nothing sent again
    expect(rpc.simulations).toBe(1); // nothing built again
  });

  it('submits the same signed transaction again while it can still land', async () => {
    const { rpc, sender, first } = await failedFirstAttempt();
    rpc.sendScript = ['pending'];
    const { sent } = await sender.send('pay:Pay 1 XLM', 'Pay 1 XLM', op(), [], noReport, live());
    expect(sent.hash).toBe(first);
    expect(new Set(rpc.sent)).toEqual(new Set([first]));
    expect(rpc.simulations).toBe(1);
  });

  it('builds a new transaction only once the earlier one has expired', async () => {
    let now = Date.now();
    const { rpc, sender, first } = await failedFirstAttempt(() => now);
    rpc.txStatus.set(first, 'NOT_FOUND');
    now += 60 * 60 * 1000; // an hour later: past the transaction's 300-second time bound
    rpc.sendScript = ['pending'];
    const checked = rpc.sent.length;
    await sender.send('pay:Pay 1 XLM', 'Pay 1 XLM', op(), [], noReport, live());
    expect(rpc.simulations).toBe(2); // built again
    expect(rpc.sent.length).toBe(checked + 1);
  });

  it('returns a completed action without touching the network', async () => {
    const rpc = new FakeRpc();
    const sender = new Sender(rpc.network, Keypair.random());
    const a = await sender.send('add:Add rule 1', 'Add rule 1', op(), [], noReport, live());
    const b = await sender.send('add:Add rule 1', 'Add rule 1', op(), [], noReport, live());
    expect(b).toBe(a);
    expect(rpc.sent).toHaveLength(1);
    expect(rpc.simulations).toBe(1);
  });

  it('sends nothing once aborted, even between simulation and submission', async () => {
    const rpc = new FakeRpc();
    const sender = new Sender(rpc.network, Keypair.random());
    const before = new AbortController();
    before.abort();
    await expect(sender.send('k', 'x', op(), [], noReport, before.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(rpc.simulations).toBe(0);

    const during = new AbortController();
    rpc.onSimulate = () => during.abort();
    await expect(sender.send('k', 'x', op(), [], noReport, during.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(rpc.simulations).toBe(1);
    expect(rpc.sent).toEqual([]);
    expect(sender.isPending('k')).toBe(false);
  });
});

describe('Sender: what it reports to the page', () => {
  it('reports the submitted hash, then the confirmed record', async () => {
    const rpc = new FakeRpc();
    const sender = new Sender(rpc.network, Keypair.random());
    const phases: Phase[] = [];
    const { record } = await sender.send('k', 'Pay 1 XLM', op(), [], (p) => phases.push(p), live());
    const submitted = phases.filter((p) => p.submitted !== undefined);
    const confirmed = phases.filter((p) => p.confirmed !== undefined);
    expect(submitted.map((p) => p.submitted!.hash)).toEqual([record.hash]);
    expect(confirmed.map((p) => p.confirmed)).toEqual([record]);
    expect(phases.indexOf(submitted[0]!)).toBeLessThan(phases.indexOf(confirmed[0]!));
    expect(record.signatures).toEqual([]);
  });

  it('reports a confirmation found when resuming', async () => {
    const { rpc, sender, first } = await failedFirstAttempt();
    rpc.txStatus.set(first, 'SUCCESS');
    const phases: Phase[] = [];
    await sender.send('pay:Pay 1 XLM', 'Pay 1 XLM', op(), [], (p) => phases.push(p), live());
    expect(phases.filter((p) => p.confirmed !== undefined).map((p) => p.confirmed!.hash)).toEqual([first]);
  });
});
