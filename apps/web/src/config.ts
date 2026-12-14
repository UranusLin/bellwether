/**
 * Links and network settings for the page, in one place. The repository URL
 * is not final.
 */
export const LINKS = {
  repository: { label: 'Source on GitHub', url: 'https://github.com/UranusLin/bellwether' },
  hackathon: { label: 'Stellar Hacks: Full Orbit', url: 'https://dorahacks.io/hackathon/stellar-hacks-full-orbit' },
  bell: { label: 'Bell, Protocol 30 upgrade guide', url: 'https://stellar.org/blog/developers/bell-protocol-30-upgrade-guide' },
} as const;

export const RPC_URL = 'https://soroban-testnet.stellar.org';
export const EXPLORER_TX = 'https://stellar.expert/explorer/testnet/tx/';
export const EXPLORER_CONTRACT = 'https://stellar.expert/explorer/testnet/contract/';
export const EXPLORER_ACCOUNT = 'https://stellar.expert/explorer/testnet/account/';

/**
 * The upstream contracts the walkthrough uses, as deployed on testnet (see
 * packages/walkthrough/src/config.ts for their provenance).
 */
export const OZ_ACCOUNT_WASM_HASH = 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1';
export const OZ_ED25519_VERIFIER = 'CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4';
export const OZ_ED25519_VERIFIER_WASM_HASH = '60e8798db610bdaf3370d39ebda56ee1dc2c15ce1c3a9e28b528bfa24a06b477';

/** Test XLM moved into each smart account, and paid out of it, in stroops. */
export const FUNDING_STROOPS = 50_000_000n; // 5 XLM
export const PAYMENT_STROOPS = 10_000_000n; // 1 XLM
