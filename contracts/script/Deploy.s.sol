// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {QuireDeploy} from "./QuireDeploy.sol";
import {TreasuryFactory} from "../src/TreasuryFactory.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";

/// @notice Deploys the ERC-8004 registries (reference implementation, behind ERC-1967 proxies), all facets and the
///         TreasuryFactory. On a chain without tUSD8 (local anvil) it deploys MockUSD8 instead.
///         Writes ../deployments/<chainId>.json.
contract Deploy is Script, QuireDeploy {
    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PK");
        address deployer = vm.addr(pk);
        address token = vm.envOr("TUSD8_ADDRESS", address(0));
        address entryPoint = vm.envOr("ENTRYPOINT_V07", address(0));
        if (token.code.length == 0) token = address(0);

        vm.startBroadcast(pk);
        if (token == address(0)) token = address(new MockUSD8());
        Registries memory r = _deployRegistries(deployer);
        Facets memory f = _deployFacets();
        TreasuryFactory factory = _deployFactory(
            f,
            TreasuryFactory.Defaults({
                token: token,
                identityRegistry: r.identity,
                reputationRegistry: r.reputation,
                validationRegistry: r.validation,
                entryPoint: entryPoint
            })
        );
        vm.stopBroadcast();

        string memory o = "deploy";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "deployBlock", block.number);
        vm.serializeAddress(o, "deployer", deployer);
        vm.serializeAddress(o, "token", token);
        vm.serializeAddress(o, "entryPoint", entryPoint);
        vm.serializeAddress(o, "identityRegistry", r.identity);
        vm.serializeAddress(o, "reputationRegistry", r.reputation);
        vm.serializeAddress(o, "validationRegistry", r.validation);
        vm.serializeAddress(o, "erc8004Bootstrap", r.bootstrap);
        vm.serializeAddress(o, "identityImpl", r.identityImpl);
        vm.serializeAddress(o, "reputationImpl", r.reputationImpl);
        vm.serializeAddress(o, "validationImpl", r.validationImpl);
        vm.serializeAddress(o, "diamondCutFacet", f.cut);
        vm.serializeAddress(o, "diamondLoupeFacet", f.loupe);
        vm.serializeAddress(o, "ownershipFacet", f.ownership);
        vm.serializeAddress(o, "pauseFacet", f.pause);
        vm.serializeAddress(o, "mandateFacet", f.mandate);
        vm.serializeAddress(o, "batchFacet", f.batch);
        vm.serializeAddress(o, "ledgerFacet", f.ledger);
        vm.serializeAddress(o, "pqApprovalFacet", f.pq);
        vm.serializeAddress(o, "accountFacet", f.account);
        vm.serializeAddress(o, "diamondInit", f.init);
        string memory json = vm.serializeAddress(o, "treasuryFactory", address(factory));
        string memory path = string.concat("../deployments/", vm.toString(block.chainid), ".contracts.json");
        vm.writeJson(json, path);
        console.log("wrote", path);
    }
}
