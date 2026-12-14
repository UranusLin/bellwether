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
- `scripts/smoke-testnet.sh` deploys the verifier to testnet. It submits one valid ML-DSA-65 signature in a real transaction, which returns `true`. It also checks that a corrupted signature is rejected with `Error(Crypto, InvalidInput)` during simulation.
- `packages/signer` (`@bellwether/signer`, TypeScript, not published): ML-DSA key generation, import and export, key data and signature data in the verifier's formats, the account's auth digest, the account's signature argument for any mix of signers, an ed25519 signer for OpenZeppelin's ed25519 verifier, and a helper that signs authorization entries and submits a transaction. Its source uses no Node APIs. Unit tests run offline with `pnpm test`.
- `pnpm demo`: a walkthrough on testnet with a standard OpenZeppelin smart account, steps 1 to 3 of the story below. See [How to run](#how-to-run).

The story, and how far it is built:

1. Create a standard OpenZeppelin smart account controlled by an Ed25519 key. **Built** (`pnpm demo`).
2. Add an ML-DSA-65 key to the live account in one transaction, authorized by the Ed25519 key. **Built.**
3. Pay out of the account with the ML-DSA key alone. **Built.**
4. Hybrid mode: require both keys. Not built yet. The signer library builds the signature argument for several signers of mixed kinds, but only offline unit tests cover that so far.
5. Retire the Ed25519 key. Not built yet.
6. An issuer scenario. Not built yet.
7. A cost table across parameter sets and modes. Not built yet; `pnpm demo` reports the fees of its own transactions only.

Also not built yet:

- A web demo.
- A CLI for generating keys and signing outside the walkthrough.
- CI has been written (`.github/workflows/ci.yml` for Rust, `.github/workflows/ts.yml` for TypeScript) but has not yet run, because the repository has not been pushed.
- A security audit.

## How to run

Requirements:

- Node.js 22.12 or later and pnpm. `@stellar/stellar-sdk` 17 needs Node 22.12. `package.json` names pnpm 12.21.0, which Corepack or a recent pnpm switches to. The walkthrough was run with Node 26.13 and pnpm 12.21, and also with Node 22.14.
- Rust and the Stellar CLI as listed under [Build and test](#build-and-test). The walkthrough builds the verifier Wasm with `stellar contract build`. No prebuilt Wasm is committed. Without the CLI the walkthrough stops and says what to install.
- Internet access to `https://soroban-testnet.stellar.org` and Friendbot.

No keys, accounts, environment variables or configuration files are needed:

```sh
pnpm install
pnpm demo
```

Every run starts from nothing, so it can be repeated. It creates two new testnet accounts through Friendbot, a fee payer and a payment recipient. It deploys a new instance of the Bellwether verifier and creates a new smart account. Nothing is saved, and secret keys are never printed.

The smart account is deployed from OpenZeppelin `stellar-accounts` v0.8.0, the account Wasm `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1`, which is already on testnet. stellar/smart-account-kit's deployment notes record this build (upstream commit `ddc327eb`) and its testnet upload. Its README recommends the build for new wallets, and its demo uses it. Bellwether does not modify or upload any account code. The Ed25519 signer uses the OpenZeppelin Ed25519 verifier instance that smart-account-kit uses on testnet (`CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4`). That instance runs the build from stellar-contracts commit `1e513890` (Wasm `60e8798d…`), not the v0.8.0 build. The walkthrough checks both Wasm hashes on testnet before it starts.

What each step does:

1. Deploys the account with one signer, `External(Ed25519 verifier, public key)`, in its default rule 0. It then checks that the auth digest computed locally equals the account's own `auth_digest`, and funds the account with 5 test XLM.
2. Calls the account's `add_context_rule` with a new default rule whose only signer is `External(Bellwether verifier, 65 ‖ sha256(public key))`, authorized by the Ed25519 key under rule 0. A rule without policies requires all of its signers, so the new rule accepts the ML-DSA key alone.
3. Transfers 1 XLM from the account through the native asset contract. Only the ML-DSA key signs, under the new rule. It then pays a second time to show the cost once the account's storage is warm.

Each step also checks that one invalid authorization is refused. The check runs in simulation with `__check_auth` enforced, so nothing is sent:

| Step | Attempt | Refused with |
| --- | --- | --- |
| 1 | the ML-DSA key signs before its rule exists | `Error(Contract, #3000)`, `ContextRuleNotFound` |
| 2 | the ML-DSA key signs under the Ed25519 rule 0 | `Error(Contract, #3002)`, `UnvalidatedContext` |
| 3 | the ML-DSA signature has one byte changed | `Error(Crypto, InvalidInput)`, from the host's ML-DSA check |

The output of a run from a fresh clone on 2026-12-15, trimmed:

```text
Setup
  verifier Wasm        8e1bbf7a9670771b603562887394dcc9a35e6a92f505192fc7022cfcd5e2408f (3859 bytes, stellar contract build)
  fee payer            GDDG3GQ2KYCK5XFNUB6GUK6UNOJGUOWTHBSLKQ2ZPV6SKFUYXODFIZMF (new, funded by Friendbot)
  account Wasm         c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1 (OpenZeppelin stellar-accounts v0.8.0, on testnet)
  ed25519 verifier     CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4 (OpenZeppelin, existing instance, Wasm 60e8798d…)
  ML-DSA verifier      CCZJMKS2UAHVE6SDQVUFZH5VCWUI7NP3BUOXGPIA43XOYEYAZTK5SG45 (new instance of the Bellwether verifier)
  ...

Step 2. Add an ML-DSA-65 key to the live account in one transaction, signed by the ed25519 key
  new rule 1 "ml-dsa-65": Default context, one signer External(CCZJMKS2…, 65 ‖ sha256(pk)), no policies
  ok    tx fd61c22bf4af04c1b6ee83e1855b49dbcab45513f5582fdf0097fd08f56941e4
        https://stellar.expert/explorer/testnet/tx/fd61c22bf4af04c1b6ee83e1855b49dbcab45513f5582fdf0097fd08f56941e4
        fee 727,044 stroops, of which rent 712,502; 1796 bytes
  ok    refused as expected: the ML-DSA key cannot use the classical rule 0
        simulation failed with Error(Contract, #3002); nothing was sent

Step 3. Pay 1 XLM out of the account with the ML-DSA key alone
  ok    refused as expected: a corrupted ML-DSA signature is rejected
        simulation failed with Error(Crypto, InvalidInput); nothing was sent
  ok    tx 72a3c26cc4f7254cdc14e71075a73d728be333122a4d7734a2eea43d5f033bb2
        https://stellar.expert/explorer/testnet/tx/72a3c26cc4f7254cdc14e71075a73d728be333122a4d7734a2eea43d5f033bb2
        fee 541,945 stroops, of which rent 520,118; 6644 bytes
  ...
  check account balance 5 → 3 XLM; recipient received 2 XLM

Summary
  account   CC33C733LLTMIW3IRH6BWCYXMZIS6Q2LQPQLC2JOQPULL7NP4XIFYMVL
  verifier  CCZJMKS2UAHVE6SDQVUFZH5VCWUI7NP3BUOXGPIA43XOYEYAZTK5SG45
  rules     0 = ed25519 key (OpenZeppelin verifier), 1 = ML-DSA-65 key (Bellwether verifier)
  refused   3 invalid authorizations, each in simulation

Step                                   Transaction hash                                                  Fee (stroops)  Instructions
-------------------------------------  ----------------------------------------------------------------  -------------  ------------
Setup: deploy ML-DSA verifier          f424646595f502e3a04a629c89d27f56109514471468ad5299a58203be7176a5         34,565       729,324
1. Create account (ed25519 signer)     52259bca4a5bd166ea99d147c7eb381de828d705c4b3a6822bfcf290918f8033        272,472     2,044,522
Setup: fund account                    13fba7c4c5471b431ea9e74abc2da7b2f3b703bdfaaf834835e48d868caf3f55        282,816       242,286
2. Add ML-DSA-65 rule (ed25519 signs)  fd61c22bf4af04c1b6ee83e1855b49dbcab45513f5582fdf0097fd08f56941e4        727,044     3,911,981
3. Pay 1 XLM, ML-DSA key alone         72a3c26cc4f7254cdc14e71075a73d728be333122a4d7734a2eea43d5f033bb2        541,945     4,762,450
3. Pay 1 XLM again (steady state)      838945727ecf3dff720427a2cc00af8164daa4e9fcf15e9cc5ba607b6cf93885         23,159     4,759,730

Fees are what the network charged, in stroops (1 XLM = 10,000,000 stroops).
Instructions are the budget declared from the enforcing simulation, not a measurement.
Done in 54 s.
```

Notes on the output:

- Most of the fee in steps 1 and 2, in the funding transaction and in the first payment is rent for new or extended ledger entries, as the network reports it. This run does not break that rent down by entry. The second payment, with the same ML-DSA-65 key, cost 23,159 stroops.
- The ML-DSA payment envelope is 6644 bytes. The public key and the signature account for 5261 of them.
- The 54 seconds include building the verifier from a fresh clone, with crates already in the local Cargo cache. Once the Wasm is built, a run took about 40 seconds. Testnet confirms each transaction in about 5 seconds.
- The verifier Wasm hash above is the build from this machine. If your build has a different hash, and that hash is not on testnet yet, the walkthrough uploads it first and adds a `Setup: upload verifier Wasm` row. An upload of an earlier 3847-byte build of the verifier through the same helper cost 11,065 stroops.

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
pnpm test:testnet    # runs the walkthrough on testnet and checks its outcomes
pnpm verify-sets     # verifies one ML-DSA-44, -65 and -87 signature on testnet
```

The signer's unit tests include a check that reads `contracts/verifier/src/lib.rs`. It fails if the context string, tags or lengths there differ from the TypeScript constants. The auth-digest tests use values that the v0.8.0 account's own `auth_digest` returned on testnet.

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
- **Unaudited.** The verifier has not been audited. Use it on testnet only.
- **The digest does not name the verifier or the key.** The account's auth digest binds the account address, the Soroban authorization payload and the context rule ids. It does not bind the verifier address or the key data. A signature could therefore also be checked through another deployment of this verifier. Replaying it there would still need the same account, the same Soroban payload (including its nonce and expiry) and the same rule ids. That account must also have registered the same key hash under that other deployment.
- **Large signatures.** Every authorization carries the public key and the signature, 3.7 to 7.2 KB. This adds to transaction size and fees.

## License

MIT. See [LICENSE](LICENSE).
