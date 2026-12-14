# Bellwether

A post-quantum signer for existing Stellar smart accounts.

Some keys are meant to last for years. A tokenized fund's issuer admin key or a treasury's recovery key protects assets for a long time, and an Ed25519 signature made today could be forged once a large quantum computer exists. Stellar Protocol 30 (CAP-87) added native ML-DSA (NIST FIPS 204) signature verification to Soroban. Bellwether is a verifier contract that lets an existing OpenZeppelin smart account add an ML-DSA key as a signer in one transaction, without moving funds to a new account.

Built during Stellar Hacks: Full Orbit (December 2026) with the help of AI coding assistants. All code was written during the submission period.

## Status

What exists now:

- `contracts/verifier`: an immutable, stateless Soroban verifier for ML-DSA-44, ML-DSA-65 and ML-DSA-87 (no admin, no storage, no upgrade function). Its interface matches the `Verifier` that OpenZeppelin `stellar-accounts` v0.8.0 smart accounts call.
- Tests that run offline with `cargo test`:
  - NIST ACVP known-answer tests for the host's ML-DSA primitive.
  - Contract-level tests that use signatures from an independent Rust FIPS 204 implementation.
  - Property tests over 96 random cases each: flipping a byte anywhere in the signature data, or anywhere in the message, makes verification fail with the expected error.
- `scripts/smoke-testnet.sh` and `pnpm verify-sets` call the verifier directly on testnet.
- `packages/signer` (`@bellwether/signer`, TypeScript, not published): ML-DSA key generation, import and export, key data and signature data in the verifier's formats, the account's auth digest, the account's signature argument with its signer map in host order, an Ed25519 signer for OpenZeppelin's Ed25519 verifier, and a helper that signs authorization entries and submits a transaction. Its source uses no Node APIs: it is typechecked without Node types, and `pnpm test` bundles it with esbuild for the browser platform, which fails on any Node built-in module. The web demo below runs it in the browser; its end-to-end test has passed in Playwright's Chromium, Firefox and WebKit. Unit tests run offline with `pnpm test`. On testnet, the signature argument has carried one Ed25519 signer, one ML-DSA signer of each parameter set, and an Ed25519 + ML-DSA-65 pair in one map (step 4). It can also encode `Delegated` signers, but the nested authorization entries those need are not built, and none has been used on chain.
- `pnpm demo`: the whole story below on testnet, with standard OpenZeppelin smart accounts. See [How to run](#how-to-run).
- `apps/web`: a static web page that runs steps 1 to 5 of that story on testnet from the browser, with no wallet. See [Web demo](#web-demo).

The story. Every step runs in `pnpm demo`:

1. Create a standard OpenZeppelin smart account (account A) controlled by an Ed25519 key.
2. Add an ML-DSA-65 key to the live account in one transaction, authorized by the Ed25519 key.
3. Pay out of the account with the ML-DSA key alone.
4. Hybrid mode, on a second account B: one rule that needs both keys, then remove B's Ed25519-only rule so that only the hybrid rule remains.
5. Retire the Ed25519 key on account A by removing its rule, so that only the ML-DSA key remains.
6. Issuer scenario: account A becomes the admin of a new asset's Stellar Asset Contract, and the issuer account is locked. See [Issuer scenario](#issuer-scenario).
7. A cost table measured in the same run. See [Costs](#costs).

Steps 4 and 5 use two accounts because they end in different places. A moves all the way to ML-DSA only; B shows the hybrid policy as the place an owner stops. On one account, a hybrid rule next to the single-key rules would not be stronger, because either single-key rule could still be selected.

Not built yet:

- A hosted copy of the web demo. The link will be added here.
- A CLI for generating keys and signing outside the walkthrough.
- CI has been written (`.github/workflows/ci.yml` for Rust, `.github/workflows/ts.yml` for TypeScript) but has not yet run, because the repository has not been pushed.
- A security audit.

## How to run

Requirements:

- Node.js 22 (22.12 or later), 24, or 26 and later, as `package.json` `engines` says, and pnpm. `@stellar/stellar-sdk` 17 needs Node 22.12, and Vitest 5 supports these release lines. The full `pnpm demo` was run with Node 26.13 and with Node 22.14; Node 24 has not been tried. `package.json` names pnpm 12.21.0, which Corepack or a recent pnpm switches to.
- Rust and the Stellar CLI as listed under [Build and test](#build-and-test). The walkthrough builds the verifier Wasm with `stellar contract build`. The only prebuilt Wasm in the repository is the web demo's copy in `apps/web/verifier/` (see [Web demo](#web-demo)); the walkthrough does not use it. Without the CLI the walkthrough stops and says what to install.
- Internet access to `https://soroban-testnet.stellar.org` and Friendbot.

No keys, accounts, environment variables or configuration files are needed:

```sh
pnpm install
pnpm demo            # all seven steps
pnpm demo --quick    # steps 1 to 3 only
```

Every run starts from nothing, so it can be repeated. It funds new testnet accounts through Friendbot: three fee payers, a payment recipient, an asset issuer and an asset holder. It deploys a new instance of the Bellwether verifier and creates three new smart accounts: A, B and the scratch account C used for costs. Nothing is saved, and secret keys are never printed. Accounts A, B and C use separate fee payers and run at the same time. The output is still printed in step order.

The smart accounts run OpenZeppelin's v0.8.0 multisig smart-account example, the build that Smart Account Kit recommends (Wasm hash `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1`). It is used as deployed on testnet, not modified by us; Smart Account Kit's deployment notes record the build (upstream commit `ddc327eb`) and its testnet upload. The Ed25519 signers use the OpenZeppelin Ed25519 verifier instance that Smart Account Kit uses on testnet (`CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4`). That instance runs the build from stellar-contracts commit `1e513890` (Wasm `60e8798d…`), not the v0.8.0 build. The walkthrough checks both on testnet before it starts.

If either is missing, for example after a testnet reset, the walkthrough builds both from the pinned upstream source and uses that build instead:

```sh
scripts/build-upstream-account.sh   # what the walkthrough runs; prints the Wasm paths and hashes
pnpm demo --local-upstream          # forces this path even when testnet has the deployed build
```

The script clones OpenZeppelin/stellar-contracts at tag `v0.8.0` into `.cache/upstream/`, which is git-ignored. It checks that the tag is commit `ddc327eb92d63709436da3a8455f641c2d5476c5` and builds `multisig-account-example` and `multisig-ed25519-verifier-example` with the Stellar CLI and Rust 1.91.1. No upstream source or binary is committed here. With Stellar CLI 30.0.1 the account Wasm comes out at 48,273 bytes with hash `e56226e72ec1b162bf5bb171e671fca48b6b04caa89c94bcb703162299b08b57`. That is the same size as the deployed build but a different hash. Smart Account Kit built with Stellar CLI 28.1.0, and the walkthrough prints the difference when it uses a local build. A `--quick --local-upstream` run on 2026-12-15 uploaded that account Wasm for 75,011,997 stroops, almost all of it rent, and deployed a new Ed25519 verifier instance. Steps 1 to 3 then passed on both.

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

Hybrid mode relies on two rules in OpenZeppelin v0.8.0 (`smart_account/storage.rs`). A rule without policies is satisfied only when every one of its signers signs (`get_validated_context_by_id`). A signature from a signer outside the selected rule is refused (`do_check_auth`). The hybrid payments put an Ed25519 signer and an ML-DSA signer in one signature map. The map is built in host order, and the walkthrough passes the signers in the opposite order on purpose.

Rotating the key on account A takes two transactions: step 2 adds the ML-DSA rule, and step 5 removes the Ed25519 rule.

The output of a second `pnpm demo` run in a fresh clone on 2026-12-15, trimmed:

```text
Setup
  verifier Wasm      8e1bbf7a9670771b603562887394dcc9a35e6a92f505192fc7022cfcd5e2408f (3859 bytes, stellar contract build)
  account Wasm       c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1
                     OpenZeppelin v0.8.0 multisig smart-account example, the build Smart Account
                     Kit recommends, already on testnet; used as deployed, not modified
  ed25519 verifier   CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4 (OpenZeppelin, existing instance, Wasm 60e8798d…)
        ML-DSA verifier = CD2X5MSLOYWXHCV36IAGTPRD6WMNG2AAGQJXLOUSCIPXMDAFCXQN77R7
  ...

Step 1. ...
Step 2. ...
Step 3. Account A: pay with the ML-DSA key alone
  ok    refused: a corrupted ML-DSA signature
        Error(Crypto, InvalidInput), Error(Auth, InvalidAction); in simulation; nothing was sent
  ok    Pay 1 XLM from A, ML-DSA key alone (first use)
        https://stellar.expert/explorer/testnet/tx/a3527c904a1ca123b13531dc1c81ba369fc803ad8658404f930974150d9442a3
        fee 544,920 stroops, of which rent 523,094; 6644 bytes
  ok    Pay 1 XLM from A again (steady state)
        https://stellar.expert/explorer/testnet/tx/fa811c6e462c781e06bcd0a7bc14a377fb9808229f2cd5242738e35351585e01
        fee 23,158 stroops, of which rent 1,333; 6644 bytes
  check account A 5 → 3 XLM; recipient received 2 XLM

Step 4. Hybrid mode, on a second account B: one rule that needs both keys
  Upstream semantics this relies on (OpenZeppelin stellar-accounts v0.8.0, smart_account/storage.rs):
  a rule without policies is satisfied only when every one of its signers signs
  (get_validated_context_by_id), and a signature from a signer outside the selected rule is
  refused (do_check_auth). So a policy-free rule with two signers requires both.
  ...  (create and fund account B)
  ok    Pay 1 XLM from B, ed25519 key under rule 0 (first use)
        https://stellar.expert/explorer/testnet/tx/3468cc39454921fc6dab1d6f4e11d799bd53c1c0ebc617291599cb9e62cd0096
        fee 525,327 stroops, of which rent 515,514; 1440 bytes
  ok    Pay 1 XLM from B, ed25519 key again (steady state)
        https://stellar.expert/explorer/testnet/tx/779fe9f4ea1e4697612c4300446d6616f39378d48aecc327a142626abfbba499
        fee 11,145 stroops, of which rent 1,333; 1440 bytes
  ok    Add rule 1 = [ed25519, ML-DSA-65], signed by the ed25519 key under rule 0
        https://stellar.expert/explorer/testnet/tx/f2420e97eb9834c07c31896ac45f33b7f99eac96cf0c716cf7868b6a91714e1d
        fee 350,731 stroops, of which rent 333,667; 2120 bytes
        the signer map in each hybrid authorization holds the ed25519 signer, then the ML-DSA signer (host order of their verifier addresses)
  ok    refused: the ed25519 key alone under the hybrid rule
        Error(Contract, #3002) = UnvalidatedContext, Error(Auth, InvalidAction); in simulation; nothing was sent
  ok    refused: the ML-DSA key alone under the hybrid rule
        Error(Contract, #3002) = UnvalidatedContext, Error(Auth, InvalidAction); in simulation; nothing was sent
  ok    Pay 1 XLM from B, both keys under the hybrid rule (first use)
        https://stellar.expert/explorer/testnet/tx/46d4f826dcad238f89b323eb726954e55c651df23a6b426cb744b291486ba310
        fee 549,865 stroops, of which rent 526,883; 6992 bytes
  ok    Pay 1 XLM from B, both keys again (steady state)
        https://stellar.expert/explorer/testnet/tx/3092d8526147c46d4f50d2a2848d7890e6f83355c8de88d3a49808b4e39268b4
        fee 24,314 stroops, of which rent 1,333; 6992 bytes
  ok    Remove rule 0 (ed25519 alone), signed by both keys under the hybrid rule
        https://stellar.expert/explorer/testnet/tx/40654cb822ddae9450929d31fda058c4afc9909c997dcc1ca6f47ba7d1af5b30
        fee 24,186 stroops, of which rent 1,333; 6712 bytes
  check account B has one rule left: the hybrid rule
  ok    refused: the ed25519 key alone under its old rule 0
        Error(Contract, #3000) = ContextRuleNotFound, Error(Auth, InvalidAction); in simulation; nothing was sent

Step 5. Account A: retire the ed25519 key, so only the ML-DSA key remains
  ok    Remove rule 0 (ed25519), signed by the ML-DSA key under rule 1
        https://stellar.expert/explorer/testnet/tx/56db075cfbdb2f8358c22cae45e0dab5bddc179f1f41ab79a47a2f78b5ec72d4
        fee 24,880 stroops, of which rent 1,333; 6564 bytes
  check account A has one rule left: rule 1, the ML-DSA-65 key
  rotation took two transactions: step 2 added the ML-DSA rule, this one removed the ed25519 rule
  ok    refused: the ed25519 key under its old rule 0
        Error(Contract, #3000) = ContextRuleNotFound, Error(Auth, InvalidAction); in simulation; nothing was sent
  ok    refused: the ed25519 key under rule 1
        Error(Contract, #3002) = UnvalidatedContext, Error(Auth, InvalidAction); in simulation; nothing was sent
  ok    Pay 1 XLM from A, ML-DSA key alone, after the retirement
        https://stellar.expert/explorer/testnet/tx/7a6da01038cf3ffbe05e53f86de17e40d1633eebfa7d54a11f852737bdb02d3e
        fee 23,158 stroops, of which rent 1,333; 6644 bytes

Step 6. Issuer: account A becomes the admin of a new asset, authorized by ML-DSA
  issuer GAQT5AMNPJS4ZWWODKXEIRDEZSUMKEBZQK3D7HLGQPBP2OGUTI3IV62F (new classic account), asset BWFUND, holder GAP5DTBULFSNCYGVRBM6VEA6V33HVGI6VW6UHWWHT72AS77VDUVUZ2JD
  ok    Issuer sets AUTH_REVOCABLE and AUTH_CLAWBACK_ENABLED
        https://stellar.expert/explorer/testnet/tx/96acc5ddf7a2fe992c1219941125023e7c3e65d798c0dfb9cebca109f0d17d47
        fee 100 stroops; 208 bytes
  ok    Holder opens a BWFUND trustline
        https://stellar.expert/explorer/testnet/tx/68563c51ffe4ca91575a4b73ccada7ec315644ac05b298089bccd2b979389259
        fee 100 stroops; 228 bytes
  ok    Deploy the Stellar Asset Contract for BWFUND
        https://stellar.expert/explorer/testnet/tx/2c46a16befc7ac77ad4eb2ffbb1b2d4cdf92ed68a69dfae76e8a375ab32e745b
        fee 144,987 stroops, of which rent 141,992; 316 bytes
        asset contract CA4LAZ6PUWXFHHKSGGIHGQODN4U4N4LHEJE6II5YTDDJGOYY54CH7AHN
  ok    set_admin(account A), signed by the issuer as current admin
        https://stellar.expert/explorer/testnet/tx/e7668eeaee0a1a62a7e9a6ecbc5f51878c8844e4572cd5c92e5ca20579a47751
        fee 3,786 stroops; 460 bytes
  check the asset contract’s admin is now account A
  The issuer key is classical and still controls the classic side of the asset: it could issue
  with a classic payment, change trustline flags or claw back outside the contract. Lock it:
  ok    Issuer sets its master key weight to 0 (no other signers)
        https://stellar.expert/explorer/testnet/tx/1a0c58e7a8d6a3c4f35542f0e7553949d61e6a8039267b03119409d3d202bb13
        fee 100 stroops; 208 bytes
  ok    refused: the locked issuer key tries to issue 1 BWFUND with a classic payment
        txBadAuth; by the network; nothing was applied
  account A now administers the asset; each call below is authorized by the ML-DSA key alone (rule 1)
  ok    mint 1000 BWFUND to the holder
        https://stellar.expert/explorer/testnet/tx/7df96c6006d00fc8168282afe0fd466d294fbcda7052d0660cd5fa1b10843c4a
        fee 21,484 stroops, of which rent 1,333; 6496 bytes
        holder: 1000 BWFUND, authorized
  ok    set_authorized(holder, false): freeze
        https://stellar.expert/explorer/testnet/tx/d0150cda14aaa69bcf477f079c7ac5628603a8e60cc5f8310594f066f8c13977
        fee 22,390 stroops, of which rent 1,333; 6536 bytes
        holder: 1000 BWFUND, frozen (not authorized)
  ok    set_authorized(holder, true): unfreeze
        https://stellar.expert/explorer/testnet/tx/6616665b0d0abb18d079580978894d23507a2a6ae0a27ea8dac7b2c5f10d2ea3
        fee 21,484 stroops, of which rent 1,333; 6496 bytes
        holder: 1000 BWFUND, authorized
  ok    clawback 250 BWFUND from the holder
        https://stellar.expert/explorer/testnet/tx/7ca2a6576530268784560344222664ae03b228b23192261187b22337e62717c5
        fee 21,512 stroops, of which rent 1,333; 6504 bytes
        holder: 750 BWFUND, authorized

Step 7. Costs measured in this run
  ...
  Signing mode                Sig data (B)  Fee, steady (stroops)  Tx size (B)  Instructions  Fee, first use  Rent, first use
  --------------------------  ------------  ---------------------  -----------  ------------  --------------  ---------------
  ed25519                               64                 11,145         1440     2,526,655         525,327          515,514
  ML-DSA-44                           3732                 19,490         5112     3,661,433          19,490            1,333
  ML-DSA-65                           5261                 23,158         6644     4,756,217         544,920          523,094
  ML-DSA-87                           7219                 27,949         8600     6,519,582         549,712          523,095
  hybrid ed25519 + ML-DSA-65          5325                 24,314         6992     6,083,075         549,865          526,883
  ...

Summary
  verifier    CD2X5MSLOYWXHCV36IAGTPRD6WMNG2AAGQJXLOUSCIPXMDAFCXQN77R7
  account A   CAAOUVXMJHPMMPOM2V6QRDJTEYIHS4XT7KYZ5QRPAL5PVS7UED4DQFD2 (ML-DSA-65 key only, after step 5)
  account B   CDRI6Z43DBLFK4IXWSM3AQJZNTERKLBDZMRKHDWNGFPI2NMYC7QHFHVE (hybrid rule only)
  asset       BWFUND issued by GAQT5AMNPJS4ZWWODKXEIRDEZSUMKEBZQK3D7HLGQPBP2OGUTI3IV62F (locked), contract CA4LAZ6PUWXFHHKSGGIHGQODN4U4N4LHEJE6II5YTDDJGOYY54CH7AHN
  refused     9 invalid authorizations
  ...  (one row per transaction)

Done in 78 s.
```

Notes on the output:

- Fees are what the network charged. Most of the large fees are rent; see [Costs](#costs).
- Warm, with the verifier already built, full runs took 75 to 89 seconds, and `--quick` took 41 seconds. In a fresh clone, the first run took 95 seconds including the verifier build, and the second took 78. Testnet confirms a transaction about every 5 seconds.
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

What the page does:

- It makes every key in the page: a fee payer, which Friendbot funds, and ed25519 and ML-DSA-65 keys for two accounts. Keys stay in the page's memory and are never shown; a reload starts a new session.
- Step 0 checks that OpenZeppelin's account code and ed25519 verifier (the ones the walkthrough uses) are on testnet, and says so if testnet was reset. It uploads the verifier code if testnet lacks it and deploys a new verifier instance for the session.
- Steps 1 to 6 follow the walkthrough: create account A with an ed25519 key, add the ML-DSA-65 key, pay with it alone, two refusals in simulation, retire the ed25519 key, then hybrid mode on account B. Each step lists its transactions with explorer links, fees and sizes, and the session panel shows each account's rules as read back from the chain.
- The issuer scenario and the cost table are not run by the page. It shows `docs/costs.md` as `pnpm costs` measured it, labelled with that file's date and commit.

The verifier Wasm in the page is `apps/web/verifier/bellwether_verifier.wasm`, a copy of `stellar contract build --package bellwether-verifier --locked` (Stellar CLI 30.0.1, Rust 1.91.1). Its SHA-256 is recorded next to it in `bellwether_verifier.wasm.sha256`, and `pnpm web:build` fails if the two differ. The Rust CI job rebuilds the contract and fails if the build differs from the recorded hash. To rebuild and compare by hand:

```sh
pnpm --filter @bellwether/web verifier-wasm            # rebuild and compare
pnpm --filter @bellwether/web verifier-wasm --update   # after a contract change: copy the build and record its hash
```

`pnpm web:e2e` builds the page, serves it, and runs a Playwright test in headless Chromium that presses "Run all" and waits for every step to pass on testnet. It also checks the refusals and confirms one transaction through the RPC. It saves full-page screenshots to `apps/web/screenshots/`, which is git-ignored. It downloads Chromium for Playwright the first time. It is not part of `pnpm test` and does not run in CI. A run on 2026-12-15 took 94 seconds for 12 transactions. `pnpm web:e2e` runs Chromium. On 2026-12-15 the same test also passed, once each, in Playwright's Firefox and WebKit builds; desktop Safari and mobile browsers have not been tried.

## Issuer scenario

A tokenized fund's issuer keeps admin rights over its asset for years: minting, freezing holders and clawing back. Step 6 moves those rights behind an ML-DSA key:

1. A new issuer account sets `AUTH_REVOCABLE` and `AUTH_CLAWBACK_ENABLED`. A holder opens a trustline, and the asset's Stellar Asset Contract is deployed.
2. The issuer, as the contract's current admin, calls `set_admin(account A)`. A is the account from steps 1 to 5, whose only rule now holds the ML-DSA-65 key.
3. The issuer locks its own account by setting its master key weight to 0. It has no other signers.
4. Account A calls `mint`, `set_authorized(false)`, `set_authorized(true)` and `clawback` on the asset contract. The ML-DSA key alone authorizes each call. The holder's balance goes 1000, 1000 (frozen), 1000, 750.

What remains classical, and what the lock changes:

- Before the lock, the issuer key still controlled the classic side of the asset. It could issue with a classic payment, change trustline flags and claw back outside the contract, whoever the contract's admin is.
- After the lock, that key cannot sign anything. The walkthrough sends a classic payment from the issuer, and the network rejects it with `txBadAuth`. All four admin calls above ran after the lock and succeeded. On testnet, the contract admin does not need the issuer account's signature.
- The lock cannot be undone. Nobody can change the issuer account's flags again, and if the admin account loses its keys, nobody can mint or freeze any more.

## Costs

[`docs/costs.md`](docs/costs.md) holds the table that `pnpm costs` measured on testnet, with the date and commit. `pnpm demo` prints the same table without writing the file. Each row is a 1 XLM transfer out of a smart account; "steady" is the second identical transfer:

```text
Signing mode                Sig data (B)  Fee, steady (stroops)  Tx size (B)  Instructions  Fee, first use  Rent, first use
--------------------------  ------------  ---------------------  -----------  ------------  --------------  ---------------
ed25519                               64                 11,146         1440     2,527,353         523,775          513,961
ML-DSA-44                           3732                 19,491         5112     3,664,946          19,491            1,333
ML-DSA-65                           5261                 23,159         6644     4,759,730         543,346          521,519
ML-DSA-87                           7219                 27,950         8600     6,523,095         548,137          521,519
hybrid ed25519 + ML-DSA-65          5325                 24,316         6992     6,088,515         548,281          525,297
```

- An ML-DSA-65 authorization costs about 12,000 stroops more than an Ed25519 one, steady state. ML-DSA-87 costs about 17,000 more. Most of the difference follows the transaction size, because the public key and the signature travel with every authorization.
- The first authorization under a rule pays about 0.05 XLM of rent, whatever the key type. OpenZeppelin's account extends the time to live of a rule's and its signers' storage entries to 30 days whenever it reads them during authorization (`get_persistent_entry`). New entries start with less, so the first read pays the extension. ML-DSA-44 shows no first-use rent here because its rule had already been read when that key signed the transaction that added the ML-DSA-87 rule.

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
- **Rotation is two transactions.** Adding the ML-DSA rule and removing the Ed25519 rule are separate calls. Between them, either key can authorize on its own. The account code also allows removing the last rule, which would lock the account.
- **Issuer accounts stay classical unless locked.** Handing the Stellar Asset Contract admin to a smart account does not stop the issuer key from acting on the classic side of the asset. Locking the issuer account (master weight 0, no signers) stops that. It cannot be undone; see [Issuer scenario](#issuer-scenario).
- **Unaudited.** The verifier has not been audited. Use it on testnet only.
- **The digest does not name the verifier or the key.** The account's auth digest binds the account address, the Soroban authorization payload and the context rule ids. It does not bind the verifier address or the key data. A signature could therefore also be checked through another deployment of this verifier. Replaying it there would still need the same account, the same Soroban payload (including its nonce and expiry) and the same rule ids. That account must also have registered the same key hash under that other deployment.
- **Large signatures.** Every authorization carries the public key and the signature, 3.7 to 7.2 KB. This adds to transaction size and fees.

## License

MIT. See [LICENSE](LICENSE).
