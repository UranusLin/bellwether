/**
 * Step 6 set-up: a new classic asset with revocation and clawback enabled, a
 * holder with a trustline, and the asset's Stellar Asset Contract. This runs
 * in its own lane while accounts A and B work. Handing the contract's admin
 * to account A and locking the issuer happen in account A's lane, after
 * step 5 (story-a.ts).
 */
import { Asset, AuthClawbackEnabledFlag, AuthRevocableFlag, Keypair, Operation } from '@stellar/stellar-sdk';
import { NETWORK_PASSPHRASE } from './config.js';
import type { Lane } from './lane.js';

export interface IssuedAsset {
  readonly code: string;
  readonly issuer: string;
  readonly sac: string;
  readonly holder: string;
}

export interface PreparedAsset extends IssuedAsset {
  readonly asset: Asset;
  /** The issuer's key; it signs set_admin and then locks its own account. */
  readonly issuerKey: Keypair;
}

/** `lane.payer` is the issuer. */
export async function prepareIssuer(lane: Lane, holder: Keypair): Promise<PreparedAsset> {
  const issuer = lane.payer;
  const code = 'BWFUND';
  const asset = new Asset(code, issuer.publicKey());
  const sac = asset.contractId(NETWORK_PASSPHRASE);

  lane.print(`  issuer ${issuer.publicKey()} (new classic account), asset ${code}, holder ${holder.publicKey()}`);
  await lane.sendClassic('Issuer sets AUTH_REVOCABLE and AUTH_CLAWBACK_ENABLED', issuer, [
    Operation.setOptions({ setFlags: (AuthRevocableFlag | AuthClawbackEnabledFlag) as never }),
  ]);
  await lane.sendClassic(`Holder opens a ${code} trustline`, holder, [Operation.changeTrust({ asset })]);
  await lane.send(`Deploy the Stellar Asset Contract for ${code}`, Operation.createStellarAssetContract({ asset }), [], issuer);
  lane.print(`        asset contract ${sac}`);
  return { code, issuer: issuer.publicKey(), sac, holder: holder.publicKey(), asset, issuerKey: issuer };
}
