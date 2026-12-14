#!/usr/bin/env bash
# Testnet smoke check for the verifier.
#
# Deploys the verifier to Stellar testnet and calls `verify` twice with a
# fresh ML-DSA-65 key. The valid signature is submitted in a real transaction
# and must return true. The corrupted signature must be rejected with the
# host's ML-DSA error, Error(Crypto, InvalidInput); that happens during
# simulation, so no transaction is submitted for it.
#
# Uses the CLI identity `bellwether-dev`, created and funded by Friendbot if it
# does not exist. Testnet only. No secret key is printed.
#
# Usage: scripts/smoke-testnet.sh [existing-contract-id]
set -euo pipefail
cd "$(dirname "$0")/.."

network=testnet
source=bellwether-dev

if ! stellar keys address "$source" >/dev/null 2>&1; then
  stellar keys generate "$source" --network "$network" --fund
fi
echo "Source account: $(stellar keys address "$source")"

if [[ $# -ge 1 ]]; then
  contract=$1
else
  stellar contract build --package bellwether-verifier >/dev/null
  contract=$(stellar contract deploy \
    --wasm target/wasm32v1-none/release/bellwether_verifier.wasm \
    --source "$source" --network "$network")
fi
echo "Verifier contract: $contract"

eval "$(cargo run -q --example smoke_sign -p bellwether-verifier)"

invoke() {
  stellar contract invoke --id "$contract" --source "$source" --network "$network" \
    --send=yes -- verify \
    --signature_payload "$DIGEST" --key_data "$KEY_DATA" --sig_data "$1"
}

echo
echo "== valid ML-DSA-65 signature (expect: true) =="
invoke "$SIG_DATA"

echo
echo "== corrupted signature (expect: Error(Crypto, InvalidInput)) =="
if output=$(invoke "$BAD_SIG_DATA" 2>&1); then
  echo "$output"
  echo "FAIL: corrupted signature was accepted" >&2
  exit 1
fi
echo "$output"
if [[ $output != *"Error(Crypto, InvalidInput)"* ]]; then
  echo "FAIL: the call failed, but not with the ML-DSA verification error" >&2
  exit 1
fi
echo "OK: corrupted signature was rejected by ML-DSA verification"
