# Bellwether

A post-quantum signer for existing Stellar smart accounts.

## For judges

- **What it is.** An asset issuer or a treasury can put a post-quantum (ML-DSA) key in charge of an existing OpenZeppelin smart account and retire the old key, without changing address. Everything here runs on Stellar testnet; nothing is audited or on mainnet.
- **Where it comes from.** The hackathon's Ideas list has "Quantum-safe account. A smart account that verifies ML-DSA signatures, new in Protocol 30." Stellar's guide [Adding ML-DSA to an existing account](https://developers.stellar.org/docs/build/quantum-readiness/upgrade-existing-accounts) shows how to add the signer, and the table in [Quantum Readiness](https://developers.stellar.org/docs/build/quantum-readiness) tells asset issuers to "Plan for Stage 2". Step 6 of the walkthrough, the issuer step, shows what an issuer can already do on testnet: the smart account becomes the asset's admin, then mints, freezes and claws back with the ML-DSA key alone, and the issuer's classical key is locked. See [Issuer scenario](#issuer-scenario).
- **One click, no wallet.** <https://bellwether-pq.vercel.app> runs the story on testnet in the browser, in about two minutes.
- **One command.** `pnpm install && pnpm demo`, with no keys or configuration. Run again from a fresh clone on 2026-12-24 (Node 26.13, Rust and the Stellar CLI already installed): all eight steps passed in 123 s. Step 8 is skipped if Manatee Wallet's verifier is not on testnet.
- **One number.** A 1 XLM payment out of the smart account costs 23,160 stroops in fees when an ML-DSA-65 key authorizes it, against 11,147 with Ed25519 (0.0023 against 0.0011 XLM; measured on testnet 2026-12-15, see [Costs](#costs)).
- **Works with another verifier.** The same signer also pays through Manatee Wallet's deployed testnet verifier, for all three parameter sets; only the context string and the key-data layout change. See [Works with another verifier](#works-with-another-verifier).
- **Not the first verifier.** Stellar's guide lists community verifiers (Manatee Wallet and an ML-DSA smart account demo), and Manatee's has a similar layout to this one (the account keeps the SHA-256 of the public key, and the key travels with each signature). What this repository adds: retiring the classical key, a hybrid rule that needs both keys, the issuer path, a check of each thing that must be refused, and cost tables for all three parameter sets.

Some keys are meant to last for years. A tokenized fund's issuer admin key or a treasury's recovery key protects assets for a long time, and an Ed25519 signature made today could be forged once a large quantum computer exists. Stellar Protocol 30 (CAP-87) added native ML-DSA (NIST FIPS 204) signature verification to Soroban. Bellwether is a verifier contract that lets an existing OpenZeppelin smart account add an ML-DSA key as a signer in one transaction, without moving funds to a new account.

**Live demo: <https://bellwether-pq.vercel.app>.** It runs steps 1 to 5 of the story below on Stellar testnet in your browser, with no wallet and nothing to install. See [Web demo](#web-demo) for what it does and how the hosted copy is made.

**Demo video (2:29): <https://youtu.be/uhy564MvwaM>.** It records the hosted page and `pnpm demo` running against testnet. The narration is text-to-speech, and the stretches that are sped up are marked on screen.

[![CI](https://github.com/UranusLin/bellwether/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/UranusLin/bellwether/actions/workflows/ci.yml) [![TypeScript](https://github.com/UranusLin/bellwether/actions/workflows/ts.yml/badge.svg?branch=main)](https://github.com/UranusLin/bellwether/actions/workflows/ts.yml)

Built during Stellar Hacks: Full Orbit (December 2026) with the help of AI coding assistants. All code was written during the submission period.

## Status

What exists now:

- `contracts/verifier`: an immutable, stateless Soroban verifier for ML-DSA-44, ML-DSA-65 and ML-DSA-87 (no admin, no storage, no upgrade function). Its interface matches the `Verifier` that OpenZeppelin `stellar-accounts` v0.8.0 smart accounts call.
- Tests that run offline with `cargo test`:
  - NIST ACVP known-answer tests for the host's ML-DSA primitive.
  - Contract-level tests that use signatures from an independent Rust FIPS 204 implementation.
  - Property tests over 96 random cases each: flipping a byte anywhere in the signature data, or anywhere in the message, makes verification fail with the expected error.
- `scripts/smoke-testnet.sh` and `pnpm verify-sets` call the verifier directly on testnet.
- `packages/signer` (`@bellwether/signer`, TypeScript, not published): ML-DSA key generation, import and export, key data and signature data in the verifier's formats, the account's auth digest, the account's signature argument with its signer map in host order, an Ed25519 signer for OpenZeppelin's Ed25519 verifier, and a helper that signs authorization entries and submits a transaction. Its source uses no Node APIs: it is typechecked without Node types, and `pnpm test` bundles it with esbuild for the browser platform, which fails on any Node built-in module. The web demo below runs it in the browser; its end-to-end test has passed in the Chromium, Firefox and WebKit builds that Playwright bundles (see [Web demo](#web-demo)). Unit tests run offline with `pnpm test`. On testnet, the signature argument has carried one Ed25519 signer, one ML-DSA signer of each parameter set, and an Ed25519 + ML-DSA-65 pair in one map (step 4). It can also encode `Delegated` signers, but the nested authorization entries those need are not built, and none has been used on chain.
- `pnpm demo`: the whole story below on testnet, with standard OpenZeppelin smart accounts. See [How to run](#how-to-run).
- `apps/web`: a static web page that runs steps 1 to 5 of that story on testnet from the browser, with no wallet, hosted at <https://bellwether-pq.vercel.app>. See [Web demo](#web-demo).
- CI on every push and pull request. `.github/workflows/ci.yml` (Rust) checks formatting, runs Clippy and `cargo test`, builds the verifier with `stellar contract build` and fails unless the build matches the web demo's copy (SHA-256 `8e1bbf7a…`). `.github/workflows/ts.yml` (TypeScript, Node 22.12 and 24) runs `pnpm typecheck`, `pnpm test` and `pnpm web:build`. Both passed on the first push (commit `016ec2c`); on that run the Ubuntu 24.04 runner reproduced the Wasm hash `8e1bbf7a…` exactly. The badges above show the latest run on `main`.

The story. Every step runs in `pnpm demo`:

1. Create a standard OpenZeppelin smart account (account A) controlled by an Ed25519 key.
2. Add an ML-DSA-65 key to the live account in one transaction, authorized by the Ed25519 key.
3. Pay out of the account with the ML-DSA key alone.
4. Hybrid mode, on a second account B: one rule that needs both keys, then remove B's Ed25519-only rule so that only the hybrid rule remains.
5. Retire the Ed25519 key on account A by removing its rule, so that only the ML-DSA key remains.
6. Issuer scenario: after step 5, account A becomes the admin of a new asset's Stellar Asset Contract, proves it can act with the ML-DSA key, and only then is the issuer account locked. See [Issuer scenario](#issuer-scenario).
7. Cost tables measured in the same run, with each fee split into its parts. See [Costs](#costs).
8. Interop: on a new account M, the same signer pays through the ML-DSA verifier that Manatee Wallet deployed on testnet. See [Works with another verifier](#works-with-another-verifier).

Steps 4 and 5 use two accounts because they end in different places. A moves all the way to ML-DSA only; B shows the hybrid policy as the place an owner stops. On one account, a hybrid rule next to the single-key rules would not be stronger, because either single-key rule could still be selected.

Not built yet:

- A CLI for generating keys and signing outside the walkthrough.
- A security audit.

## How to run

Requirements:

- Node.js 22 (22.12 or later), 24, or 26 and later, as `package.json` `engines` says, and pnpm. `@stellar/stellar-sdk` 17 needs Node 22.12, and Vitest 5 supports these release lines. The full `pnpm demo` was run with Node 26.13 and with Node 22.14; Node 24 has not been tried. `package.json` names pnpm 12.21.0, which Corepack or a recent pnpm switches to.
- Rust and the Stellar CLI as listed under [Build and test](#build-and-test). The walkthrough builds the verifier Wasm with `stellar contract build`. The only prebuilt Wasm in the repository is the web demo's copy in `apps/web/verifier/` (see [Web demo](#web-demo)); the walkthrough does not use it. Without the CLI the walkthrough stops and says what to install.
- Internet access to `https://soroban-testnet.stellar.org` and Friendbot.

No keys, accounts, environment variables or configuration files are needed:

```sh
pnpm install
pnpm demo            # all eight steps
pnpm demo --quick    # steps 1 to 3 only
```

Every run starts from nothing, so it can be repeated. It funds new testnet accounts through Friendbot: three fee payers, a payment recipient, an asset issuer and an asset holder. It deploys a new instance of the Bellwether verifier and creates three new smart accounts: A, B and the scratch account C used for costs. Step 8, unless it is skipped, funds one more fee payer and creates a fourth smart account, M. Nothing is saved, and secret keys are never printed. Accounts A, B, C and M use separate fee payers and run at the same time. The output is still printed in step order.

The smart accounts run OpenZeppelin's v0.8.0 multisig smart-account example, the build that Smart Account Kit recommends (Wasm hash `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1`). It is used as deployed on testnet, not modified by us; Smart Account Kit's deployment notes record the build (upstream commit `ddc327eb`) and its testnet upload. The Ed25519 signers use the OpenZeppelin Ed25519 verifier instance that Smart Account Kit uses on testnet (`CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4`). That instance runs the build from stellar-contracts commit `1e513890` (Wasm `60e8798d…`), not the v0.8.0 build. The walkthrough checks both on testnet before it starts.

If either is missing, for example after a testnet reset, the walkthrough builds both from the pinned upstream source and uses that build instead:

```sh
scripts/build-upstream-account.sh   # what the walkthrough runs; prints the Wasm paths and hashes
pnpm demo --local-upstream          # forces this path even when testnet has the deployed build
```

The script clones OpenZeppelin/stellar-contracts at tag `v0.8.0` into `.cache/upstream/`, which is git-ignored. It checks that the tag is commit `ddc327eb92d63709436da3a8455f641c2d5476c5` and builds `multisig-account-example` and `multisig-ed25519-verifier-example` with the Stellar CLI and Rust 1.91.1. No upstream source or binary is committed here. With Stellar CLI 30.0.1 both hashes differ from the deployed builds. The account Wasm comes out at 48,273 bytes with hash `e56226e72ec1b162bf5bb171e671fca48b6b04caa89c94bcb703162299b08b57`: the same size as the deployed build (`c514d35e…`) but a different hash. The Ed25519 verifier Wasm comes out at 1,848 bytes with hash `ea4f36e8f8caee313e32a7058dc130adbe944fb6a47e8612553a30c4df2838f8`, not the deployed instance's `60e8798d…`, which was built from a different commit. Smart Account Kit built with Stellar CLI 28.1.0. The walkthrough prints the account hash difference when it uses a local build, and the hash of the Ed25519 verifier it deploys. A `--quick --local-upstream` run on 2026-12-15 uploaded that account Wasm for 75,011,997 stroops, almost all of it rent, and deployed a new Ed25519 verifier instance. Steps 1 to 3 then passed on both.

Each refusal below is checked in simulation with `__check_auth` enforced, so nothing is sent. The issuer check is the exception: that transaction is sent, and the network rejects it.

| Step | Attempt | Refused with |
| --- | --- | --- |
| 1 | the ML-DSA key signs before its rule exists | `Error(Contract, #3000)`, `ContextRuleNotFound` |
| 2 | the ML-DSA key signs under the Ed25519 rule 0 | `Error(Contract, #3002)`, `UnvalidatedContext` |
| 3 | the ML-DSA signature has one byte changed | `Error(Crypto, InvalidInput)`, from the host's ML-DSA check |
| 4 | the Ed25519 key alone under the hybrid rule | `Error(Contract, #3002)`, `UnvalidatedContext` |
| 4 | the ML-DSA key alone under the hybrid rule | `Error(Contract, #3002)`, `UnvalidatedContext` |
| 4 | the Ed25519 key alone under B's removed rule 0 | `Error(Contract, #3000)`, `ContextRuleNotFound` |
| 5 | the Ed25519 key under A's removed rule 0 | `Error(Contract, #3000)`, `ContextRuleNotFound` |
| 5 | the Ed25519 key under A's ML-DSA rule 1 | `Error(Contract, #3002)`, `UnvalidatedContext` |
| 6 | the locked issuer key sends a classic payment | `txBadAuth`, rejected by the network |
| 8 | through Manatee Wallet's verifier, the ML-DSA signature has one byte changed | `Error(Crypto, InvalidInput)`, from the host's ML-DSA check |
| 8 | through Manatee Wallet's verifier, a signature under Bellwether's context string | `Error(Crypto, InvalidInput)`, from the host's ML-DSA check |

Hybrid mode relies on two rules in OpenZeppelin v0.8.0 (`smart_account/storage.rs`). A rule without policies is satisfied only when every one of its signers signs (`get_validated_context_by_id`). A signature from a signer outside the selected rule is refused (`do_check_auth`). The hybrid payments put an Ed25519 signer and an ML-DSA signer in one signature map. The map is built in host order, and the walkthrough passes the signers in the opposite order on purpose.

Rotating the key on account A takes two transactions: step 2 adds the ML-DSA rule, and step 5 removes the Ed25519 rule.

The output of a `pnpm costs` run on 2026-12-15 (local time; 2026-12-14 UTC), before step 8 was added, trimmed. `pnpm costs` runs the same walkthrough as `pnpm demo` and also writes `docs/costs.md`:

```text
Setup
  verifier Wasm      8e1bbf7a9670771b603562887394dcc9a35e6a92f505192fc7022cfcd5e2408f (3859 bytes, stellar contract build)
  account Wasm       c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1
                     OpenZeppelin v0.8.0 multisig smart-account example, the build Smart Account
                     Kit recommends, already on testnet; used as deployed, not modified
  ed25519 verifier   CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4 (OpenZeppelin, existing instance, Wasm 60e8798d…)
        ML-DSA verifier = CAIAELCILXN46W2ZPF7HJRZMC7L4Y53K23HG2QSLR7Q2EAH2WORVRQO7
  ...

Step 1. ...
Step 2. ...

Step 3. Account A: pay with the ML-DSA key alone
  ok    refused: a corrupted ML-DSA signature
        Error(Crypto, InvalidInput), Error(Auth, InvalidAction); in simulation; nothing was sent
  ok    Pay 1 XLM from A, ML-DSA key alone (first use)
        https://stellar.expert/explorer/testnet/tx/3a5b6ad26c4d2de11a478f52f68d304633a5df302b0a80387026ca3126b06bde
        fee 552,450 stroops, of which rent 530,623; 6644 bytes
  ok    Pay 1 XLM from A again (steady state)
        https://stellar.expert/explorer/testnet/tx/1d6d4d1edff87b81b5b1064a291654cef8d5296ca6f4bd9377c993256a381728
        fee 23,160 stroops, of which rent 1,334; 6644 bytes
  check account A 5 → 3 XLM; recipient received 2 XLM

Step 4. Hybrid mode, on a second account B: one rule that needs both keys
  Upstream semantics this relies on (OpenZeppelin stellar-accounts v0.8.0, smart_account/storage.rs):
  a rule without policies is satisfied only when every one of its signers signs
  (get_validated_context_by_id), and a signature from a signer outside the selected rule is
  refused (do_check_auth). So a policy-free rule with two signers requires both.
  ok    Create account B
        https://stellar.expert/explorer/testnet/tx/288db95d77ca9225a507e8aef00dde4cb9cdea4d3804721c549cfaf047b2d4bb
        fee 277,698 stroops, of which rent 267,201; 1172 bytes
        account B = CAB3DNAXEKMQYRZZNJIYDWOZ7QQGDAWIHTXKKM4FDSYLJWGMNWCCZB63
  ok    Fund account B with 5 XLM
        https://stellar.expert/explorer/testnet/tx/509dc22d739e2aa25f7555494d6569eda9ab5f95b60cf18e6776b435cf6f41b2
        fee 288,416 stroops, of which rent 282,112; 732 bytes
  ok    Pay 1 XLM from B, ed25519 key under rule 0 (first use)
        https://stellar.expert/explorer/testnet/tx/20b1f4674fac25e823f8de5748250bacf7db4b9bbcf767d4857045cb7cf61d7d
        fee 532,747 stroops, of which rent 522,933; 1440 bytes
  ok    Pay 1 XLM from B, ed25519 key again (steady state)
        https://stellar.expert/explorer/testnet/tx/9b1e9908e4e99431068bd49ff8aea9cf2f4e2850fd8f3e8fe41b0fbea3d5a484
        fee 11,147 stroops, of which rent 1,334; 1440 bytes
  ok    Add rule 1 = [ed25519, ML-DSA-65], signed by the ed25519 key under rule 0
        https://stellar.expert/explorer/testnet/tx/66afceb6e80197a3100fd18d45d61358f3b81ca1f955d7167d877eedd5fdfdd6
        fee 355,476 stroops, of which rent 338,412; 2120 bytes
        the signer map in each hybrid authorization holds the ed25519 signer, then the ML-DSA signer (host order of their verifier addresses)
  ok    refused: the ed25519 key alone under the hybrid rule
        Error(Contract, #3002) = UnvalidatedContext, Error(Auth, InvalidAction); in simulation; nothing was sent
  ok    refused: the ML-DSA key alone under the hybrid rule
        Error(Contract, #3002) = UnvalidatedContext, Error(Auth, InvalidAction); in simulation; nothing was sent
  ok    Pay 1 XLM from B, both keys under the hybrid rule (first use)
        https://stellar.expert/explorer/testnet/tx/c075a3ba1ddccaa958c2faacc983d1da265bbd73aa39840c8546cf8aee4e1c42
        fee 557,451 stroops, of which rent 534,467; 6992 bytes
  ok    Pay 1 XLM from B, both keys again (steady state)
        https://stellar.expert/explorer/testnet/tx/f2a80387b7e616c1270e652bca3b5a74952f4dd343a1b861ad776a441e1f6874
        fee 24,317 stroops, of which rent 1,334; 6992 bytes
  ok    Remove rule 0 (ed25519 alone), signed by both keys under the hybrid rule
        https://stellar.expert/explorer/testnet/tx/0f9b42eb95c5094a9df60b59d8e9c7ea45624c0d86fd6d4eb1aa70ed8b53c521
        fee 24,187 stroops, of which rent 1,334; 6712 bytes
  check account B has one rule left: the hybrid rule
  ok    refused: the ed25519 key alone under its old rule 0
        Error(Contract, #3000) = ContextRuleNotFound, Error(Auth, InvalidAction); in simulation; nothing was sent

Step 5. Account A: retire the ed25519 key, so only the ML-DSA key remains
  ok    Remove rule 0 (ed25519), signed by the ML-DSA key under rule 1
        https://stellar.expert/explorer/testnet/tx/c5fa0a2f4b7be554ca9e3c0b91a89456341322f2be27c4ac4c0891db1f36621c
        fee 24,883 stroops, of which rent 1,334; 6564 bytes
  check account A has one rule left: rule 1, the ML-DSA-65 key
  rotation took two transactions: step 2 added the ML-DSA rule, this one removed the ed25519 rule
  ok    refused: the ed25519 key under its old rule 0
        Error(Contract, #3000) = ContextRuleNotFound, Error(Auth, InvalidAction); in simulation; nothing was sent
  ok    refused: the ed25519 key under rule 1
        Error(Contract, #3002) = UnvalidatedContext, Error(Auth, InvalidAction); in simulation; nothing was sent
  ok    Pay 1 XLM from A, ML-DSA key alone, after the retirement
        https://stellar.expert/explorer/testnet/tx/dd143eb2d24a9a1a284d4db0727cb9adcf2644cd383cc0eba655befe3d841c26
        fee 23,160 stroops, of which rent 1,334; 6644 bytes

Step 6. Issuer: account A becomes the admin of a new asset, authorized by ML-DSA
  issuer GCQJTDT3AFKQQI6DEHNQMSB7KDASGNNGLD5C6DXWWUHT4HFRCGNNQHPM (new classic account), asset BWFUND, holder GDCOFLNY75HKS5AU7CBK4MOBCNRX32ZFEO277ZA4FXT6LGUW67CY4H3Y
  ok    Issuer sets AUTH_REVOCABLE and AUTH_CLAWBACK_ENABLED
        https://stellar.expert/explorer/testnet/tx/bfd00d4aa84ad9fd8900c13821125c2cea9a650ae7a5079d07f32fe5d1d7515a
        fee 100 stroops; 208 bytes
  ok    Holder opens a BWFUND trustline
        https://stellar.expert/explorer/testnet/tx/6b53ae6ec3daf49100140d1ec2c2fec9dd6dec10432e525b73c824022eb04dc3
        fee 100 stroops; 228 bytes
  ok    Deploy the Stellar Asset Contract for BWFUND
        https://stellar.expert/explorer/testnet/tx/87fd097798e90ad8b11ac3d3d6bb349b72722e4f9702c00717bd55160f0cdf64
        fee 147,027 stroops, of which rent 144,032; 316 bytes
        asset contract CC3UE6SHZWZVDJJ3ONNGHA5JUZL3IZ4TLSM62OHJJ7E6XY4VL7RJ3PVN
  account A has one rule left (step 5): rule 1, the ML-DSA-65 key
  ok    set_admin(account A), signed by the issuer as current admin
        https://stellar.expert/explorer/testnet/tx/b9f216a153783f48496b064ad5cc98f9640568d3daa789bf4ed73b430f6af149
        fee 3,786 stroops; 460 bytes
  check the asset contract’s admin is now account A
  before locking the issuer, prove that account A can act as admin with the ML-DSA key alone:
  ok    set_authorized(holder, true), a harmless admin call, authorized by the ML-DSA key alone
        https://stellar.expert/explorer/testnet/tx/54ed25babbdf00ef425f337d119fb66bd6a3e1ac46be28d56d7d0d8023cb26b0
        fee 20,180 stroops, of which rent 1,334; 6496 bytes
  The issuer key is classical and still controls the classic side of the asset: it could issue
  with a classic payment, change trustline flags or claw back outside the contract. Lock it.
  The lock cannot be undone. This is a testnet demonstration that throws its keys away: do not
  copy it to mainnet as is. There, test the admin path first and keep a way to recover the
  admin account (see README, Limits) before locking an issuer.
  ok    Issuer sets its master key weight to 0 (no other signers)
        https://stellar.expert/explorer/testnet/tx/e3a42da19b2d078b2d9a3268f49cba91b7f1adcb36330f33687760154eb1dba2
        fee 100 stroops; 208 bytes
  ok    refused: the locked issuer key tries to issue 1 BWFUND with a classic payment
        txBadAuth; by the network; nothing was applied
  account A now administers the asset; each call below is authorized by the ML-DSA key alone (rule 1)
  ok    mint 1000 BWFUND to the holder
        https://stellar.expert/explorer/testnet/tx/376b7ad4df93de10cca24e1f287e560c1fdce74e2b435de746398d637b7ac90b
        fee 21,485 stroops, of which rent 1,334; 6496 bytes
        holder: 1000 BWFUND, authorized
  ok    set_authorized(holder, false): freeze
        https://stellar.expert/explorer/testnet/tx/fb5c2f64edb5e3b2dd3685abb8a26ed5fae42605763a9e82fb5145ef0e63a9c7
        fee 22,391 stroops, of which rent 1,334; 6536 bytes
        holder: 1000 BWFUND, frozen (not authorized)
  ok    set_authorized(holder, true): unfreeze
        https://stellar.expert/explorer/testnet/tx/5481ae0b9eb45b5e8b8d26fe85a72693b5dcff8c5e381e871c34aa685d6f6211
        fee 21,485 stroops, of which rent 1,334; 6496 bytes
        holder: 1000 BWFUND, authorized
  ok    clawback 250 BWFUND from the holder
        https://stellar.expert/explorer/testnet/tx/75e7f8b33c878404eebe3e80871fc32fd6f51999b1e3400de5c8ca3e48dda07a
        fee 21,513 stroops, of which rent 1,334; 6504 bytes
        holder: 750 BWFUND, authorized

Step 7. Costs measured in this run
  ...  (scratch account C: ML-DSA-44 and ML-DSA-87 transfers)

  Signing mode                Sig data (B)  Fee, steady (stroops)  Tx size (B)  Instructions  Fee, first use  Rent, first use
  --------------------------  ------------  ---------------------  -----------  ------------  --------------  ---------------
  ed25519                               64                 11,147         1440     2,527,353         532,747          522,933
  ML-DSA-44                           3732                 19,492         5112     3,664,946          19,492            1,334
  ML-DSA-65                           5261                 23,160         6644     4,759,730         552,450          530,623
  ML-DSA-87                           7219                 27,951         8600     6,523,095         557,241          530,623
  hybrid ed25519 + ML-DSA-65          5325                 24,317         6992     6,087,902         557,451          534,467

  Steady-state fee by part (stroops):
  Signing mode                Tx size    CPU  Ledger entries  Ledger bytes  Events   Rent  Inclusion   Total
  --------------------------  -------  -----  --------------  ------------  ------  -----  ---------  ------
  ed25519                       3,734    759           4,531           220     469  1,334        100  11,147
  ML-DSA-44                    11,738  1,100           4,531           220     469  1,334        100  19,492
  ML-DSA-65                    15,078  1,428           4,531           220     469  1,334        100  23,160
  ML-DSA-87                    19,340  1,957           4,531           220     469  1,334        100  27,951
  hybrid ed25519 + ML-DSA-65   15,836  1,827           4,531           220     469  1,334        100  24,317

  ...  (notes, as in docs/costs.md)

Summary
  verifier    CAIAELCILXN46W2ZPF7HJRZMC7L4Y53K23HG2QSLR7Q2EAH2WORVRQO7
  account A   CCAABNP2LEERJ55FBXOG27FKFABEUVBEO6VEYR6I5VTG3MYPNH3S6LPF (ML-DSA-65 key only, after step 5)
  account B   CAB3DNAXEKMQYRZZNJIYDWOZ7QQGDAWIHTXKKM4FDSYLJWGMNWCCZB63 (hybrid rule only)
  asset       BWFUND issued by GCQJTDT3AFKQQI6DEHNQMSB7KDASGNNGLD5C6DXWWUHT4HFRCGNNQHPM (locked), contract CC3UE6SHZWZVDJJ3ONNGHA5JUZL3IZ4TLSM62OHJJ7E6XY4VL7RJ3PVN
  refused     9 invalid authorizations
  ...  (one row per transaction)

Done in 99 s.
```

Notes on the output:

- Fees are what the network charged. Most of the large fees are rent; see [Costs](#costs).
- Full runs typically take 1.5 to 2 minutes on a warm machine; the first run in a new clone also builds the contract. Measured on 2026-12-15 on an Apple Silicon Mac: warm full runs took 93 and 99 seconds, and `pnpm test:testnet` 97 and 101 seconds. In a new clone, the first full run took 110 seconds including the contract build (with the Cargo cache already filled). `--quick` took 56 and 61 seconds. With step 8, which runs in parallel with the others, a warm full run on 2026-12-24 took 99 seconds, and one from a fresh clone 123 seconds including the contract build (with the Cargo cache already filled). Testnet confirms a transaction about every 5 seconds.
- Cold, the first run also builds the verifier, and the walkthrough streams that build's output. With Rust 1.91.1 already installed, an empty Cargo cache and an empty target directory, the build took 27 seconds on an Apple Silicon Mac, including downloading the crates. It produced the same Wasm hash as the warm builds. A machine without the pinned toolchain first downloads it through rustup; that download was not measured.
- The verifier Wasm hash in the output is the build from this machine. If your build has a different hash, and that hash is not on testnet yet, the walkthrough uploads it first. An upload of an earlier 3847-byte build of the verifier through the same helper cost 11,065 stroops.

`pnpm verify-sets` calls the verifier's `verify` directly, without an account, once per parameter set in a real transaction. A run on 2026-12-15 printed:

```text
Set        sig_data bytes  Transaction hash                                                  Fee (stroops)  Instructions  Envelope bytes
---------  --------------  ----------------------------------------------------------------  -------------  ------------  --------------
ML-DSA-44            3732  333acfa5740b1cb7341ad7d2750c3ca8792d11cf03f70046252f185d80b03427         10,477     2,251,148            4168
ML-DSA-65            5261  4a158f43369f2f70a68e4f799e9808b512cd606ced01c3f4d591f4113f782f56         14,143     3,345,788            5700
ML-DSA-87            7219  658a8892909737bc3a091fd09971e48919f404bc0e69298bd586138712f70d0d         18,936     5,109,152            7656
```

Other commands:

```sh
pnpm typecheck       # TypeScript, strict mode
pnpm test            # offline unit tests (signer and walkthrough)
pnpm test:testnet    # runs the full walkthrough on testnet and checks the outcome of every step
pnpm verify-sets     # verifies one ML-DSA-44, -65 and -87 signature on testnet
pnpm costs           # runs the full walkthrough and writes docs/costs.md
```

The signer's unit tests include a check that reads `contracts/verifier/src/lib.rs`. It fails if the context string, tags or lengths there differ from the TypeScript constants. The auth-digest tests use values that the v0.8.0 account's own `auth_digest` returned on testnet.

## Web demo

`apps/web` is a static page (Vite, React, TypeScript) that lets anyone run the story on testnet in a browser, with nothing installed and no wallet:

```sh
pnpm install
pnpm web:dev          # http://localhost:5173
```

`pnpm web:build` writes the static site to `apps/web/dist`, and `pnpm web:preview` serves that build. Neither needs Rust or the Stellar CLI.

Hosted copy: <https://bellwether-pq.vercel.app> serves the output of `pnpm web:build`, run locally from commit `1b429ea` (the redesigned page described below) and uploaded to Vercel as static files. It is not built or deployed from GitHub, so a later commit does not change it until someone uploads a new build. On 2026-12-15, after that upload, the page's entry script had the same file name (a content hash) as the local build's, and the eight Playwright tests passed against it in headless Chromium (`E2E_BASE_URL=https://bellwether-pq.vercel.app pnpm --filter @bellwether/web e2e`, which starts no local server); the full run sent its 12 transactions with no Content-Security-Policy violation.

What the page does:

- It makes every key in the page: a fee payer, which Friendbot funds, and ed25519 and ML-DSA-65 keys for two accounts. Keys stay in the page's memory and are never shown; a reload starts a new session.
- Step 0 checks that OpenZeppelin's account code and ed25519 verifier (the ones the walkthrough uses) are on testnet, and says so if testnet was reset. It uploads the verifier code if testnet lacks it and deploys a new verifier instance for the session.
- Steps 1 to 6 follow the walkthrough: create account A with an ed25519 key, add the ML-DSA-65 key, pay with it alone, two refusals in simulation, retire the ed25519 key, then hybrid mode on account B. Each step lists its transactions with explorer links, fees and sizes, and the session panel shows each account's rules as read back from the chain.
- The issuer scenario and the cost tables are not run by the page. It is built from `docs/costs.json`, the same rows `pnpm costs` writes to `docs/costs.md`, labelled with their date and commit.
- Running a failed step again does not repeat what already happened. Actions that succeeded are not sent again. For a transaction that was submitted but not confirmed, the page asks the network what became of it: if it landed, its result is used; while it can still land, the same signed transaction is submitted again, which the network applies at most once; only after it failed or expired is a new one built. While the step runs again, its transactions already confirmed stay listed and counted in the fees.
- "Start over" during a step stops it before its next network call; a transaction already sent may still land. While a step runs, the browser asks before a reload or close.
- The production build carries a Content-Security-Policy: only the page's own scripts, styles, fonts and images, and connections only to the testnet RPC and Friendbot.

What the page shows:

- The top of the page holds the "Run all seven steps" button, which is on the first screen at the laptop and phone sizes test 7 below checks, and a figure of the signatures as objects (beside the button on wide screens; on a 375 × 812 phone screen it starts below the first screen): one small bronze tile per byte, drawn to scale with three.js. Four slabs: an ed25519 signature (64 tiles), an ML-DSA-65 signature (3,309 tiles), the ML-DSA-65 public key that every ML-DSA signature carries (1,952 tiles), and the 33 bytes the account keeps for that key. The sizes come from `apps/web/src/sizes.ts`, which a unit test checks against `@bellwether/signer`. Until the session signs, every tile has the same height and the caption says the sizes come from FIPS 204. When the session's engine reports a signed transaction, the tiles take the bytes of that real signature (a tile's height and tone are its byte value) and the caption names the transaction and its step; when the network confirms it, the tiles settle onto a bronze base and the label says it is cast into the ledger. The ML-DSA slabs follow the latest transaction with an ML-DSA signature (step 3 first, then steps 5 and 6); the ed25519 slab follows the latest ed25519 signature (step 2 first). The 33-tile slab shows the key data read back from chain for the ML-DSA key shown, and its label names the account that stores it. While a key's data has not been read back yet (key B, for all of step 6), the slab keeps the last key data read back and the caption says whose it is and that the new key's has not been read back yet. Signatures and public keys come from the engine's `submitted` and `confirmed` reports (`apps/web/src/engine/sender.ts`); no secret key is exposed.
- The 3D code (three.js) is a separate chunk loaded after first paint. The page works before it arrives. If the browser gives no WebGL context, the chunk is not loaded and the 2D to-scale bar figure takes the 3D figure's place, with no message. Otherwise the 2D figure is further down, under "What gets written on chain, drawn to scale". If the browser later drops the WebGL context, the page frees the 3D figure and shows the 2D one in its place for the rest of the visit. Rendering pauses while the figure is off screen or the tab is hidden, and the pixel ratio is capped at 2. Everything in the scene is procedural: no textures, models or fonts are fetched.
- Beside the ledger (above it on narrow screens), a diagram of accounts A and B shows their rules as last read from the chain, which key sits on which rule, the key data each rule stores, A's balance, and the fees the session has paid. A rule this page read earlier and no longer finds is shown struck through as removed.
- The running entry is the stage: each transaction is stamped as it confirms, with its fee and its signature data drawn to scale. Finished entries condense to their stamps (a diamond per confirmed transaction, a struck circle per refusal), totals and what the chain verified; the transactions and checks are one click away in a native `<details>`. Refusals stay visible.
- Small animations (stamps drawn, fees counted up, new rules grown in, retired rules struck through) use anime.js, loaded on demand. The DOM always holds the final values; the animations only lead up to them. A newer count cancels an older one on the same number, and in a hidden tab, where animation frames stop, a count is not started or ends on the final value at once. With `prefers-reduced-motion: reduce` there is no idle motion or counting, anime.js is not loaded, and the 3D figure draws still frames.
- The measured section adds bars of each signing mode's steady-state fee on one linear scale, from the same `docs/costs.json` rows as the tables.
- New runtime dependencies: `three` 0.187.0 and `animejs` 5.0.1, both pinned.

The verifier Wasm in the page is `apps/web/verifier/bellwether_verifier.wasm`, a copy of `stellar contract build --package bellwether-verifier --locked` (Stellar CLI 30.0.1, Rust 1.91.1). Its SHA-256 is recorded next to it in `bellwether_verifier.wasm.sha256`, and `pnpm web:build` fails if the two differ. The Rust CI job rebuilds the contract and fails if the build differs from the recorded hash. To rebuild and compare by hand:

```sh
pnpm --filter @bellwether/web verifier-wasm            # rebuild and compare
pnpm --filter @bellwether/web verifier-wasm --update   # after a contract change: copy the build and record its hash
```

`pnpm web:e2e` builds the page, serves the production build and runs eight Playwright tests in headless Chromium against testnet:

1. Presses "Run all seven steps" (which must be on the first screen) and waits for every step to pass. It checks the refusals, the rules read back from the chain (including account A's rule 0 shown as removed), that the 3D figure shows step 3's confirmed ML-DSA signature and names the same transaction as the ledger, that counted-up totals end on the exact values, and confirms one transaction through the RPC. It checks that the Content-Security-Policy is present and that the page never violates it. A `securitypolicyviolation` listener records every violation with its fields in every engine, and the test checks them before and after every screenshot. Exactly one kind is set aside, and only in WebKit: Playwright's WebKit screenshot code appends `<style>body {}</style>` to the head and removes it in the same task, which the policy refuses. A mutation observer counts those nodes (that exact text, added and removed in one batch); each one excuses one refused inline-style violation with no source file and no sample, plus WebKit's console line for it, and there may be at most one per screenshot. Any other violation, any surplus, or any CSP violation at all in Chromium or Firefox fails the test. From the click on "Run all" until step 3's signature has been cast, with the 3D figure loaded and motion on, no screenshot is taken and not one violation or CSP console line may appear.
2. Drops the answer to one `sendTransaction` call and checks that the step still ends with exactly one transaction.
3. Blocks the RPC and checks the page says testnet could not be reached.
4. Takes WebGL away and checks that the 2D figure stands in at the top of the page, three.js is never downloaded, and no error or CSP violation appears.
5. Loads the 3D figure, then loses its WebGL context with `WEBGL_lose_context`, and checks that the 2D figure takes its place (no canvas, labels or caption left), with no error or CSP violation.
6. Asks for reduced motion, runs step 0, and checks that totals and stamps are final the moment it is done, that no CSS or Web Animation runs, and that anime.js is never downloaded.
7. Checks that the run button is fully on the first screen at 1366×650, 1280×720, 1440×760, 375×650 and 390×664.
8. At 375 px with every disclosure open, checks that nothing overflows sideways, that the run button is on the first screen, and that buttons and disclosure toggles are at least 24 px tall.

The first test saves screenshots to `apps/web/screenshots/`, which is git-ignored: full page and first screen at 1440 and 375 pixels, right after load and after the run, a first screen at 1440 pixels just after step 3's payment is confirmed, and the step 6 entry while its transactions are being stamped. It downloads Chromium for Playwright the first time. It is not part of `pnpm test` and does not run in CI.

Browsers: `pnpm web:e2e` uses Playwright's bundled Chromium. `pnpm --filter @bellwether/web e2e:all` runs the same eight tests in Playwright's bundled Chromium, Firefox and WebKit builds, one after another. On 2026-12-15 all 24 passed (after `pnpm web:build`, commit `2a37b0b`); the full runs took 129 s (Chromium), 82 s (Firefox) and 81 s (WebKit) for 12 transactions each. The page raised no CSP violation in Chromium or Firefox; in WebKit the only ones were the 10 from Playwright's 10 screenshot styles. All three engines gave the page a WebGL context in headless mode and drew the 3D figure. These are Playwright's engine builds, not installed browsers: desktop Safari, the installed Chrome and Firefox apps and mobile devices have not been tested.

## Issuer scenario

A tokenized fund's issuer keeps admin rights over its asset for years: minting, freezing holders and clawing back. Step 6 moves those rights behind an ML-DSA key:

1. While accounts A and B work, a new issuer account sets `AUTH_REVOCABLE` and `AUTH_CLAWBACK_ENABLED`, a holder opens a trustline, and the asset's Stellar Asset Contract is deployed.
2. After step 5, the issuer, as the contract's current admin, calls `set_admin(account A)`. A's only rule then holds the ML-DSA-65 key. The walkthrough reads the contract's admin back.
3. Account A calls `set_authorized(holder, true)`, authorized by the ML-DSA key alone. The holder is already authorized, so this changes nothing, but it proves that A can act as admin before anything irreversible happens.
4. Only then does the issuer lock its own account by setting its master key weight to 0. It has no other signers.
5. Account A calls `mint`, `set_authorized(false)`, `set_authorized(true)` and `clawback` on the asset contract. The ML-DSA key alone authorizes each call. The holder's balance goes 1000, 1000 (frozen), 1000, 750.

What remains classical, and what the lock changes:

- Before the lock, the issuer key still controlled the classic side of the asset. It could issue with a classic payment, change trustline flags and claw back outside the contract, whoever the contract's admin is.
- After the lock, that key cannot sign anything. The walkthrough sends a classic payment from the issuer, and the network rejects it with `txBadAuth`. All four admin calls above ran after the lock and succeeded. On testnet, the contract admin does not need the issuer account's signature.
- The lock cannot be undone. Nobody can change the issuer account's flags again, and if the admin account loses its keys, nobody can mint or freeze any more.

This is a testnet demonstration, and the walkthrough throws all its keys away afterwards. Do not copy it to mainnet as is. There, test the admin path on the real accounts first, and keep a way to recover the admin account (see [Limits](#limits)) before locking an issuer.

## Works with another verifier

Step 8 of `pnpm demo` uses the same signer package with an ML-DSA verifier that we did not write or deploy: [Manatee Wallet](https://github.com/lightsail-network/manatee-wallet)'s verifier on testnet, one of the two community verifiers that Stellar's guide [Adding ML-DSA to an existing account](https://developers.stellar.org/docs/build/quantum-readiness/upgrade-existing-accounts) names. A new OpenZeppelin account M, created with an Ed25519 key, adds one rule per parameter set, and each ML-DSA key alone then authorizes two 1 XLM payments.

- Verifier contract (testnet): `CANJ3PIMAOBUEIJRQN7FZ2MHUISKQH7PDXHU4L5HLRMK6HSUSFTB6J43`
- Wasm hash: `041be009d865a6e1358c3b59d48e50348e6684d514b9e60aef4a544101c5249b`

Both are published in section 12 of Manatee's [`spec/formats.md`](https://github.com/lightsail-network/manatee-wallet/blob/12c0f889ec8e4730811a4188240b0f7886ab1cb9/spec/formats.md#12-contracts-on-the-network), read at commit `12c0f889`. The step was written from sections 5 and 6 of that document, not from Manatee's code. It checks the Wasm hash on testnet first. If the contract is missing or has other code, for example after a testnet reset, the step prints one line saying why it was skipped, and the run still succeeds. The same happens if the lookup itself fails. If the step fails after that, the results of steps 1 to 7 are still printed, and the run exits with status 1.

| | Bellwether's verifier | Manatee Wallet's verifier |
| --- | --- | --- |
| Context string | `bellwether:oz-smart-account:v1` | `manatee-wallet/v1` |
| Key data | `tag ‖ sha256(public_key)`, 33 bytes | `sha256(public_key) ‖ 0x01 ‖ param ‖ role ‖ extra`; the step uses role `0x02` ("hardening") without extra bytes, 35 bytes in all |
| Parameter set chosen by | the tag stored in the key data | the length of the signature data; the spec says the verifier reads only the first 32 bytes of the key data |

The signature data (`public_key ‖ signature`), the signed digest and pure ML-DSA are the same for both. In the signer package the only addition is an optional context argument to `signDigest`; the key data is built in `packages/walkthrough/src/manatee.ts`.

The `pnpm demo` run from a fresh clone on 2026-12-24 (123 s), fees in stroops:

| Set | Rule added | First payment, fee | Second payment, fee | Second payment, Bellwether's verifier, same run |
| --- | --- | --- | --- | --- |
| ML-DSA-44 | [`250362d7…`](https://stellar.expert/explorer/testnet/tx/250362d7520d232dd59f004f41790b17caa44a5e8fac57573b383d2978905b6e) | [`41c7dfc0…`](https://stellar.expert/explorer/testnet/tx/41c7dfc09a5c4149b0a3e58b6a99a5c0e2e915a5c174bae9a291b405ae53dfd6), 199,601 | [`77be4ece…`](https://stellar.expert/explorer/testnet/tx/77be4ecef09b08c80cb2dca02970511eef46a1eaa5086cd5af5ef46174bb8b9f), 19,446 | 19,450 |
| ML-DSA-65 | [`e5a4d43f…`](https://stellar.expert/explorer/testnet/tx/e5a4d43f73954e277f8f5e85148bdf5e2e40286cd6480638904c9cd090633346) | [`90c67510…`](https://stellar.expert/explorer/testnet/tx/90c6751023850229ae08ffd54fcc856ad320352a4cace54eeb803153c26d72dc), 203,270 | [`659e2b74…`](https://stellar.expert/explorer/testnet/tx/659e2b746cfc054f82afc51260cc9b63f34de55644f3873084b338f4c21ac0ca), 23,114 | 23,118 |
| ML-DSA-87 | [`233f1656…`](https://stellar.expert/explorer/testnet/tx/233f1656f169aa11813eb36e4d424043b56971a55c5ca8f831e32f84cce9a785) | [`3cb6e3b2…`](https://stellar.expert/explorer/testnet/tx/3cb6e3b2abdc04a991df3d0ab094f65b80817d3ee9d57dd717a5edc99c7d55ff), 208,059 | [`f63bdacc…`](https://stellar.expert/explorer/testnet/tx/f63bdaccb4a1c67b79ee6c7fa19a0f3d2dabffa89135a10e2b3e458d059f9d00), 27,905 | 27,909 |

Two attempts with the ML-DSA-65 key were refused in simulation with `__check_auth` enforced, both with `Error(Crypto, InvalidInput)`:

- the signature with one byte changed;
- a signature made under Bellwether's own context string.

Limits:

- This ran on testnet only.
- We did not test whether Manatee's wallet app recognises an account or a rule set up this way.
- The verifier is Manatee's, not ours. We have not reviewed it, and Stellar's guide describes it as community-maintained and unaudited, as far as its authors know.

## Costs

[`docs/costs.md`](docs/costs.md) holds the tables that `pnpm costs` measured on testnet, with the date and the commit; [`docs/costs.json`](docs/costs.json) holds the same rows for the web page. `pnpm demo` prints the same tables without writing the files, followed by three rows for the transfers through Manatee Wallet's verifier in step 8. The files here were measured before step 8 existed and do not have those rows. Each row is a 1 XLM transfer out of a smart account; "steady" is the second identical transfer:

The figures are a dated measurement, not constants: the network's fee and rent rates move. On 2026-12-15 a run of `pnpm demo` printed 23,171 and 11,158 stroops for the ML-DSA-65 and ed25519 steady transfers, 11 more than the 2026-12-14 table for each, because the rent charged for the temporary nonce entry was 1,345 instead of 1,334. The difference between the two modes was unchanged. Expect your own run to differ by small amounts like this.

```text
Signing mode                Sig data (B)  Fee, steady (stroops)  Tx size (B)  Instructions  Fee, first use  Rent, first use
--------------------------  ------------  ---------------------  -----------  ------------  --------------  ---------------
ed25519                               64                 11,147         1440     2,527,353         532,747          522,933
ML-DSA-44                           3732                 19,492         5112     3,664,946          19,492            1,334
ML-DSA-65                           5261                 23,160         6644     4,759,730         552,450          530,623
ML-DSA-87                           7219                 27,951         8600     6,523,095         557,241          530,623
hybrid ed25519 + ML-DSA-65          5325                 24,317         6992     6,087,902         557,451          534,467
```

`pnpm costs` also splits each fee into its parts. It recomputes the non-refundable resource fee from testnet's fee settings and each transaction's declared resources, and checks that the parts add up to what the network charged; in the run above they did, for all ten transfers. Rent comes from the transaction metadata. Steady state, in stroops:

```text
Signing mode                Tx size    CPU  Ledger entries  Ledger bytes  Events   Rent  Inclusion   Total
--------------------------  -------  -----  --------------  ------------  ------  -----  ---------  ------
ed25519                       3,734    759           4,531           220     469  1,334        100  11,147
ML-DSA-44                    11,738  1,100           4,531           220     469  1,334        100  19,492
ML-DSA-65                    15,078  1,428           4,531           220     469  1,334        100  23,160
ML-DSA-87                    19,340  1,957           4,531           220     469  1,334        100  27,951
hybrid ed25519 + ML-DSA-65   15,836  1,827           4,531           220     469  1,334        100  24,317
```

- Steady state, an ML-DSA-65 transfer costs 12,013 stroops more than an Ed25519 one. Of that, 11,344 is the fee for the larger transaction (historical and bandwidth fees, which follow the envelope size: 6,644 against 1,440 bytes) and 669 is CPU. The declared instructions nearly double (4,759,730 against 2,527,353), but CPU is a small part of the fee. ML-DSA-87 costs 16,804 more: 15,606 for size and 1,198 for CPU.
- Every steady-state transfer pays 1,334 stroops of rent. Its metadata shows one TTL change: a new temporary nonce entry, which the network writes for each address authorization against replay, live for 720 ledgers (testnet's minimum for temporary entries).
- The first authorization under a rule pays about 0.053 XLM of rent. Its metadata shows the nonce entry and two of the account's persistent entries, `ContextRuleData` for the rule and `SignerData` for a signer in it, extended to 518,400 ledgers (30 days). That is consistent with `get_persistent_entry` in OpenZeppelin stellar-accounts v0.8.0 (`packages/accounts/src/smart_account/storage.rs`), which extends an entry it reads to 30 days when less than 29 days remain. The metadata gives the rent total, not the rent per entry. ML-DSA-44's first transfer shows only the nonce: its rule's entries had already been extended when that key signed the transaction that added the ML-DSA-87 rule.

## Build and test

Requirements:

- Rust 1.91.1 with the `wasm32v1-none` target. `rust-toolchain.toml` pins both, so `rustup` installs them.
- Stellar CLI 30.0.1 or later. soroban-sdk 30 builds contract Wasm only through the CLI.

```sh
cargo test                       # unit, known-answer, contract and property tests
cargo clippy --all-targets -- -D warnings
stellar contract build           # builds target/wasm32v1-none/release/bellwether_verifier.wasm
scripts/inspect-wasm.sh          # prints the Wasm size and contract interface
scripts/smoke-testnet.sh         # testnet only: deploy and verify one good and one bad signature
pnpm verify-sets                 # testnet only: deploy and verify one ML-DSA-44, -65 and -87 signature each
```

The smoke script creates and funds a CLI identity named `bellwether-dev` through Friendbot if it does not exist yet.

## How it plugs into a smart account

An OpenZeppelin smart account stores an external signer as `Signer::External(verifier_address, key_data)`. When it checks authorization, it calls `verify(hash, key_data, sig_data)` on the verifier. `hash` is the 32-byte SHA-256 digest of the account's auth-digest preimage. The account caps `key_data` at 256 bytes, and an ML-DSA public key is 1312 to 2592 bytes. Because the key cannot be stored whole, the account stores a hash of it, and each signature brings the public key with it.

| Field | Contents | Length |
| --- | --- | --- |
| `key_data` (stored in the account) | `tag ‖ sha256(public_key)` | 33 bytes |
| `sig_data` (sent with each authorization) | `public_key ‖ signature` | depends on the parameter set |
| message | the account's 32-byte `hash`, signed with pure ML-DSA | 32 bytes |
| context | `bellwether:oz-smart-account:v1` | 30 bytes |

| Parameter set | Tag byte | Public key | Signature | `sig_data` |
| --- | --- | --- | --- | --- |
| ML-DSA-44 | 44 | 1312 | 2420 | 3732 |
| ML-DSA-65 | 65 | 1952 | 3309 | 5261 |
| ML-DSA-87 | 87 | 2592 | 4627 | 7219 |

The tag is part of the stored key, so a signature cannot choose a weaker parameter set than the one the owner registered. The fixed context string keeps these signatures separate from any other use of the same ML-DSA key.

`canonicalize_key` checks only the length and the tag of the key data. Key data whose tag does not match the hashed key is accepted at registration but can never verify. One example is tag 44 over the hash of an ML-DSA-65 public key. Build key data with `keyData(publicKey, set)` from `@bellwether/signer`, which checks the public key length against the set.

`verify` returns `true` or traps, as OpenZeppelin's own verifiers do:

- Malformed input traps with a typed `VerifierError`.
- A well-formed but invalid signature traps inside the host's ML-DSA check with `Error(Crypto, InvalidInput)`. A caller using `try_call` sees this as the generic `Error(Context, InvalidAction)`.

Either way the account's authorization fails.

## Limits

- **The outer transaction is not post-quantum.** The transaction envelope, its source account and the fee payer are still signed with Ed25519. Bellwether protects what the smart account authorizes. It does not protect the classic account that submits the transaction.
- **Rotation is two transactions.** Adding the ML-DSA rule and removing the Ed25519 rule are separate calls. Between them, either key can authorize on its own.
- **Losing a key can lock the account.** An account left with only a hybrid rule, like account B, cannot authorize anything if either of its two keys is lost. An account left with one ML-DSA rule, like account A, is locked if that key is lost. The upstream account code also allows removing the last rule, which locks the account. Keep a recovery rule, or at least test the new key on a real transaction, before retiring a key.
- **Issuer accounts stay classical unless locked.** Handing the Stellar Asset Contract admin to a smart account does not stop the issuer key from acting on the classic side of the asset. Locking the issuer account (master weight 0, no signers) stops that. It cannot be undone; see [Issuer scenario](#issuer-scenario).
- **Unaudited.** The verifier has not been audited. Use it on testnet only.
- **The digest does not name the verifier or the key.** The account's auth digest binds the account address, the Soroban authorization payload and the context rule ids. It does not bind the verifier address or the key data. A signature could therefore also be checked through another deployment of this verifier. Replaying it there would still need the same account, the same Soroban payload (including its nonce and expiry) and the same rule ids. That account must also have registered the same key hash under that other deployment.
- **Large signatures.** Every authorization carries the public key and the signature, 3.7 to 7.2 KB. This adds to transaction size and fees.

## License

MIT. See [LICENSE](LICENSE).
