import { Networks } from '@stellar/stellar-sdk';

export const RPC_URL = 'https://soroban-testnet.stellar.org';
export const NETWORK_PASSPHRASE = Networks.TESTNET;
export const EXPLORER_TX = 'https://stellar.expert/explorer/testnet/tx/';

/**
 * OpenZeppelin stellar-accounts v0.8.0 smart account
 * (`examples/multisig-smart-account/account` at commit ddc327eb, package
 * `multisig-account-example`), as uploaded to testnet and mainnet by
 * stellar/smart-account-kit, whose 0.11.x release uses it by default. See
 * smart-account-kit `docs/deployments-stellar-accounts-0.8-2026-10-25.md`.
 * The walkthrough deploys new accounts from this hash; it never uploads its
 * own account code.
 */
export const OZ_ACCOUNT_WASM_HASH = 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1';

/**
 * OpenZeppelin's ed25519 verifier on testnet, the instance smart-account-kit
 * uses (`docs/deployments-protocol-27-2026-07-09.md`). It was built from
 * stellar-contracts commit 1e513890; its source is unchanged in v0.8.0.
 */
export const OZ_ED25519_VERIFIER = 'CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4';
export const OZ_ED25519_VERIFIER_WASM_HASH = '60e8798db610bdaf3370d39ebda56ee1dc2c15ce1c3a9e28b528bfa24a06b477';

/** Test XLM moved into the smart account, and paid out of it, in stroops. */
export const FUNDING_STROOPS = 50_000_000n; // 5 XLM
export const PAYMENT_STROOPS = 10_000_000n; // 1 XLM
