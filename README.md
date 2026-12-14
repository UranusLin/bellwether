# Bellwether

A post-quantum signer for existing Stellar smart accounts.

Some keys are meant to last for years. A tokenized fund's issuer admin key or a treasury's recovery key protects assets for a long time, and an Ed25519 signature made today could be forged once a large quantum computer exists. Stellar Protocol 30 (CAP-87) added native ML-DSA (NIST FIPS 204) signature verification to Soroban. Bellwether is a verifier contract that lets an existing OpenZeppelin smart account add an ML-DSA key as a signer in one transaction, without moving funds to a new account.

Built during Stellar Hacks: Full Orbit (December 2026). AI coding assistants were used; see commit history.

## Status

What exists now:

- `contracts/verifier`: an immutable, stateless Soroban verifier for ML-DSA-44, ML-DSA-65 and ML-DSA-87 (no admin, no storage, no upgrade function). Its interface matches the `Verifier` that OpenZeppelin `stellar-accounts` v0.8.0 smart accounts call.
- Tests that run offline with `cargo test`:
  - NIST ACVP known-answer tests for the host's ML-DSA primitive.
  - Contract-level tests that use signatures from an independent Rust FIPS 204 implementation.
  - Property tests over 96 random cases each: flipping a byte anywhere in the signature data, or anywhere in the message, makes verification fail with the expected error.
- `scripts/smoke-testnet.sh` deploys the verifier to testnet. It submits one valid ML-DSA-65 signature in a real transaction, which returns `true`. It also checks that a corrupted signature is rejected with `Error(Crypto, InvalidInput)` during simulation.

Not built yet:

- An end-to-end test with a real OpenZeppelin smart account registering and using this verifier. The interface matches, but no account has called it yet.
- A client library and CLI for generating keys and signing account authorizations.
- CI has been written (`.github/workflows/ci.yml`) but has not yet run, because the repository has not been pushed.
- A security audit.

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

`verify` returns `true` or traps, as OpenZeppelin's own verifiers do:

- Malformed input traps with a typed `VerifierError`.
- A well-formed but invalid signature traps inside the host's ML-DSA check with `Error(Crypto, InvalidInput)`. A caller using `try_call` sees this as the generic `Error(Context, InvalidAction)`.

Either way the account's authorization fails.

## Limits

- **The outer transaction is not post-quantum.** The transaction envelope, its source account and the fee payer are still signed with Ed25519. Bellwether protects what the smart account authorizes. It does not protect the classic account that submits the transaction.
- **Unaudited.** The verifier has not been audited. Use it on testnet only.
- **Large signatures.** Every authorization carries the public key and the signature, 3.7 to 7.2 KB. This adds to transaction size and fees.

## License

MIT. See [LICENSE](LICENSE).
