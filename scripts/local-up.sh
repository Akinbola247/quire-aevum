#!/usr/bin/env bash
# Local Aevum stand-in: anvil + the canonical EntryPoint v0.7 runtime bytecode (copied from Aevum) + full Quire
# deployment + seed data. Uses anvil's PUBLIC dev mnemonic for every role: no secrets needed.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RPC="${LOCAL_RPC_URL:-http://127.0.0.1:8545}"
PORT="${RPC##*:}"
DEV_PK=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 # anvil account 0 (public)

if ! cast chain-id --rpc-url "$RPC" >/dev/null 2>&1; then
  echo "· starting anvil on :$PORT"
  nohup anvil --chain-id 31337 --port "$PORT" --block-time 1 --host 0.0.0.0 --hardfork shanghai --accounts 16 \
    >"${TMPDIR:-/tmp}/quire-anvil.log" 2>&1 &
  for _ in $(seq 1 100); do cast chain-id --rpc-url "$RPC" >/dev/null 2>&1 && break; sleep 0.2; done
fi
cast rpc anvil_setCode 0x0000000071727De22E5E9d8BAf0edAc6f37da032 "$(cat "$ROOT/contracts/script/entrypoint-v07.runtime.hex")" --rpc-url "$RPC" >/dev/null

echo "· deploying contracts"
rm -f "$ROOT/deployments/31337.json" "$ROOT/deployments/31337.contracts.json"
(cd "$ROOT/contracts" && DEPLOYER_PK=$DEV_PK TUSD8_ADDRESS=0x0000000000000000000000000000000000000000 \
  ENTRYPOINT_V07=0x0000000071727De22E5E9d8BAf0edAc6f37da032 \
  forge script script/Deploy.s.sol --rpc-url "$RPC" --broadcast >/dev/null)

echo "· seeding vendors, treasury, mandate, PQ root, history"
(cd "$ROOT/app" && LOCAL_RPC_URL="$RPC" npx tsx scripts/seed.ts --network=local)
echo "· local sandbox ready at $RPC"
