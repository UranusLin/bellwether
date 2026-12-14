/**
 * Step 6 set-up: a new classic asset whose Stellar Asset Contract admin is
 * handed to account A, and whose issuer account is then locked.
 */
import { Asset, AuthClawbackEnabledFlag, AuthRevocableFlag, Keypair, Operation, scValToNative } from '@stellar/stellar-sdk';
import { NETWORK_PASSPHRASE } from './config.js';
import { Lane, addr, call, check } from './lane.js';

export interface IssuedAsset {
  readonly code: string;
  readonly issuer: string;
  readonly sac: string;
  readonly holder: string;
}

/** `lane.payer` is the issuer. */
export async function prepareIssuer(lane: Lane, holder: Keypair, adminAccount: Promise<string>): Promise<IssuedAsset> {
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

  const account = await adminAccount;
  await lane.send('set_admin(account A), signed by the issuer as current admin', call(sac, 'set_admin', [addr(account)]), [], issuer);
  const admin = String(scValToNative(await lane.read(sac, 'admin', [])));
  check(admin === account, `the asset admin is ${admin}, not account A`);
  lane.print('  check the asset contract’s admin is now account A');

  lane.print('  The issuer key is classical and still controls the classic side of the asset: it could issue');
  lane.print('  with a classic payment, change trustline flags or claw back outside the contract. Lock it:');
  await lane.sendClassic('Issuer sets its master key weight to 0 (no other signers)', issuer, [Operation.setOptions({ masterWeight: 0 })]);
  await lane.refuseClassic(`the locked issuer key tries to issue 1 ${code} with a classic payment`, 'txBadAuth', issuer, [
    Operation.payment({ destination: holder.publicKey(), asset, amount: '1' }),
  ]);
  return { code, issuer: issuer.publicKey(), sac, holder: holder.publicKey() };
}
