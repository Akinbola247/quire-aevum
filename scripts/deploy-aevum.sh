#!/usr/bin/env bash
# One command from funded deployer to a live, documented testnet deployment.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
set -a; . "$ROOT/.env"; set +a
BAL=$(cast balance "$(cast wallet address "$DEPLOYER_PK")" --rpc-url "$AEVUM_RPC_URL")
[ "$BAL" = "0" ] && { echo "Deployer has no QDAY: claim gas at https://faucet.qday.info"; exit 1; }
if [ ! -f "$ROOT/deployments/44005.contracts.json" ]; then
  (cd "$ROOT/contracts" && forge script script/Deploy.s.sol --rpc-url "$AEVUM_RPC_URL" --broadcast --slow)
fi
(cd "$ROOT/app" && npx tsx scripts/seed.ts --network=aevum)
"$ROOT/scripts/verify-aevum.sh" || true
echo "· seeded. Run the demo when the treasury holds tUSD8: (cd app && npx tsx scripts/demo-run.ts --network=aevum)"
