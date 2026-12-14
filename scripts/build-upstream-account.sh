#!/usr/bin/env bash
# Builds OpenZeppelin's v0.8.0 multisig smart-account example and its
# ed25519 verifier from pinned upstream source, for when testnet does not
# have them (for example after a testnet reset).
#
# The source is cloned into .cache/upstream/ (git-ignored), checked against
# the pinned commit, and built with the Stellar CLI and Rust 1.91.1, the
# toolchain smart-account-kit used for its deployed build. Nothing from
# upstream is committed to this repository.
#
# A local build need not reproduce the deployed Wasm hash
# (c514d35e… for the account): smart-account-kit built with Stellar CLI
# 28.1.0, and the CLI version can change the optimised output.
#
# Prints, as shell assignments, the paths and SHA-256 hashes of both Wasm
# files. Build output goes to stderr.
#
# Usage: scripts/build-upstream-account.sh
set -euo pipefail
cd "$(dirname "$0")/.."

repo=https://github.com/OpenZeppelin/stellar-contracts.git
tag=v0.8.0
commit=ddc327eb92d63709436da3a8455f641c2d5476c5
dir=.cache/upstream/stellar-contracts-$tag
out=.cache/upstream/wasm-$tag

if [[ ! -d $dir/.git ]]; then
  rm -rf "$dir"
  git clone --quiet --depth 1 --branch "$tag" "$repo" "$dir" >&2
fi
actual=$(git -C "$dir" rev-parse HEAD)
if [[ $actual != "$commit" ]]; then
  echo "error: $dir is at $actual, expected $tag = $commit" >&2
  exit 1
fi
if [[ -n $(git -C "$dir" status --porcelain) ]]; then
  echo "error: $dir has local changes; delete it and run again" >&2
  exit 1
fi

mkdir -p "$out"
for package in multisig-account-example multisig-ed25519-verifier-example; do
  (cd "$dir" && RUSTUP_TOOLCHAIN=1.91.1 stellar contract build --locked --package "$package" --out-dir "$PWD/../wasm-$tag") >&2
done

account=$out/multisig_account_example.wasm
verifier=$out/multisig_ed25519_verifier_example.wasm
echo "UPSTREAM_COMMIT=$commit"
echo "ACCOUNT_WASM=$PWD/$account"
echo "ACCOUNT_WASM_HASH=$(shasum -a 256 "$account" | cut -d' ' -f1)"
echo "ED25519_VERIFIER_WASM=$PWD/$verifier"
echo "ED25519_VERIFIER_WASM_HASH=$(shasum -a 256 "$verifier" | cut -d' ' -f1)"
