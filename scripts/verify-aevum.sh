#!/usr/bin/env bash
# Verifies every Quire contract on the Aevum Blockscout explorer.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
J="$ROOT/deployments/44005.contracts.json"
S="$ROOT/deployments/44005.json"
URL="https://explorer-test.qday.info/api/"
get() { python3 -c "import json,sys;print(json.load(open('$1'))$2)"; }
cd "$ROOT/contracts"
v() { # address contract [extra args]
  local addr=$1 name=$2; shift 2
  echo "· verifying $name at $addr"
  forge verify-contract "$addr" "$name" --chain 44005 --verifier blockscout --verifier-url "$URL" --watch "$@" 2>&1 | grep -E "verified|Verified|already|Error|error|Pass|Fail" | head -3
}
v "$(get $J "['diamondCutFacet']")" src/facets/DiamondCutFacet.sol:DiamondCutFacet
v "$(get $J "['diamondLoupeFacet']")" src/facets/DiamondLoupeFacet.sol:DiamondLoupeFacet
v "$(get $J "['ownershipFacet']")" src/facets/OwnershipFacet.sol:OwnershipFacet
v "$(get $J "['pauseFacet']")" src/facets/PauseFacet.sol:PauseFacet
v "$(get $J "['mandateFacet']")" src/facets/MandateFacet.sol:MandateFacet
v "$(get $J "['batchFacet']")" src/facets/BatchFacet.sol:BatchFacet
v "$(get $J "['ledgerFacet']")" src/facets/LedgerFacet.sol:LedgerFacet
v "$(get $J "['pqApprovalFacet']")" src/facets/PQApprovalFacet.sol:PQApprovalFacet
v "$(get $J "['accountFacet']")" src/facets/AccountFacet.sol:AccountFacet
v "$(get $J "['diamondInit']")" src/diamond/DiamondInit.sol:DiamondInit
v "$(get $J "['erc8004Bootstrap']")" src/erc8004/ERC8004Bootstrap.sol:ERC8004Bootstrap
v "$(get $J "['identityImpl']")" src/erc8004/IdentityRegistryUpgradeable.sol:IdentityRegistryUpgradeable
v "$(get $J "['reputationImpl']")" src/erc8004/ReputationRegistryUpgradeable.sol:ReputationRegistryUpgradeable
v "$(get $J "['validationImpl']")" src/erc8004/ValidationRegistryUpgradeable.sol:ValidationRegistryUpgradeable
for p in identityRegistry reputationRegistry validationRegistry; do
  v "$(get $J "['$p']")" src/erc8004/ERC8004Bootstrap.sol:ERC8004Proxy --guess-constructor-args --rpc-url https://rpc-test.qday.info
done
v "$(get $J "['treasuryFactory']")" src/TreasuryFactory.sol:TreasuryFactory --guess-constructor-args --rpc-url https://rpc-test.qday.info
# factory-created diamond: constructor args rebuilt from the factory's stored cuts and init arguments
ARGS=$(cd "$ROOT/app" && npx tsx scripts/diamond-ctor-args.ts --network=aevum "$(get $S "['treasury']['guardian']")" 1000000 "$(get $S "['treasury']['owner']")" 2>/dev/null | tail -1)
v "$(get $S "['treasury']['address']")" src/diamond/TreasuryDiamond.sol:TreasuryDiamond --constructor-args "$ARGS"
