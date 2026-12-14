/**
 * A stand-in for the Soroban RPC, for unit tests of the send path. It
 * answers the calls @bellwether/signer makes for a call without
 * authorization entries, and records what it was sent.
 */
import { Networks, SorobanDataBuilder, xdr, type rpc, type Transaction } from '@stellar/stellar-sdk';
import { toHex, type Network } from '@bellwether/signer';

export type SendAnswer = 'pending' | 'transport-error';
export type TxAnswer = 'SUCCESS' | 'NOT_FOUND' | 'FAILED';

export class FakeRpc {
  /** Hashes passed to sendTransaction, in order. */
  readonly sent: string[] = [];
  simulations = 0;
  /** What sendTransaction does next; the last entry repeats. */
  sendScript: SendAnswer[] = ['pending'];
  /** What getTransaction answers per hash; default SUCCESS once sent, else NOT_FOUND. */
  readonly txStatus = new Map<string, TxAnswer>();
  private readonly envelopes = new Map<string, Transaction>();
  onSimulate: () => void = () => {};

  readonly network: Network = {
    networkPassphrase: Networks.TESTNET,
    retry: { sleep: async () => {} },
    server: this as unknown as rpc.Server,
  };

  async getLedgerEntries() {
    return { latestLedger: 1, entries: [{ val: { type: 'account', value: { seqNum: 100n } } }] };
  }

  async simulateTransaction() {
    this.simulations++;
    this.onSimulate();
    return {
      _parsed: true,
      id: '1',
      latestLedger: 1,
      events: [],
      minResourceFee: '1000',
      transactionData: new SorobanDataBuilder(),
      result: { auth: [], retval: xdr.ScVal.scvVoid() },
    };
  }

  async sendTransaction(tx: Transaction) {
    const hash = toHex(tx.hash());
    this.sent.push(hash);
    this.envelopes.set(hash, tx);
    const answer = this.sendScript.length > 1 ? this.sendScript.shift()! : this.sendScript[0]!;
    if (answer === 'transport-error') throw new TypeError('Failed to fetch');
    this.txStatus.set(hash, 'SUCCESS');
    return { status: 'PENDING', hash, latestLedger: 1, latestLedgerCloseTime: 0 };
  }

  async getTransaction(hash: string) {
    const status = this.txStatus.get(hash) ?? 'NOT_FOUND';
    if (status !== 'SUCCESS') {
      return { status, txHash: hash, latestLedger: 1, resultXdr: { result: { type: 'txFailed' } } };
    }
    const tx = this.envelopes.get(hash);
    return {
      status,
      txHash: hash,
      ledger: 2,
      resultXdr: { feeCharged: 1234n },
      resultMetaXdr: { type: 'v4', value: {} },
      envelopeXdr: tx!.toEnvelope(),
      returnValue: xdr.ScVal.scvU32(7),
    };
  }
}
