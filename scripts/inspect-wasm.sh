#!/usr/bin/env bash
# Builds the verifier Wasm and prints its size and contract interface.
# Usage: scripts/inspect-wasm.sh
set -euo pipefail
cd "$(dirname "$0")/.."

stellar contract build --package bellwether-verifier >/dev/null
wasm=target/wasm32v1-none/release/bellwether_verifier.wasm

echo "Wasm: $wasm"
echo "Size: $(wc -c <"$wasm" | tr -d ' ') bytes"
echo "SHA-256: $(shasum -a 256 "$wasm" | cut -d' ' -f1)"
echo
stellar contract info interface --wasm "$wasm" --output rust
