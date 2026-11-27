// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {IDiamondCut, IDiamondLoupe, IERC173} from "../interfaces/IDiamond.sol";
import {LibDiamond} from "../libraries/LibDiamond.sol";
import {LibQuire} from "../libraries/LibQuire.sol";

/// @title DiamondInit
/// @notice One-shot initialiser delegatecalled by the diamond constructor.
contract DiamondInit {
    struct InitArgs {
        address token;
        address identityRegistry;
        address reputationRegistry;
        address validationRegistry;
        address entryPoint;
        address guardian;
        uint128 pqThreshold;
        uint64 batchTtl;
        bool reputationHooks;
        bool validationHooks;
    }

    error AlreadyInitialized();

    function init(InitArgs calldata a) external {
        LibQuire.Storage storage st = LibQuire.s();
        if (st.token != address(0)) revert AlreadyInitialized();
        if (a.token == address(0) || a.identityRegistry == address(0)) revert LibQuire.ZeroAddress();
        st.token = a.token;
        st.identityRegistry = a.identityRegistry;
        st.reputationRegistry = a.reputationRegistry;
        st.validationRegistry = a.validationRegistry;
        st.entryPoint = a.entryPoint;
        st.guardian = a.guardian;
        st.pqThreshold = a.pqThreshold;
        st.batchTtl = a.batchTtl == 0 ? 7 days : a.batchTtl;
        st.reputationHooks = a.reputationHooks && a.reputationRegistry != address(0);
        st.validationHooks = a.validationHooks && a.validationRegistry != address(0);
        st.reentrancyStatus = 1;

        LibDiamond.DiamondStorage storage ds = LibDiamond.diamondStorage();
        ds.supportedInterfaces[type(IERC165).interfaceId] = true;
        ds.supportedInterfaces[type(IDiamondCut).interfaceId] = true;
        ds.supportedInterfaces[type(IDiamondLoupe).interfaceId] = true;
        ds.supportedInterfaces[type(IERC173).interfaceId] = true;
        ds.supportedInterfaces[type(IERC721Receiver).interfaceId] = true;
        emit LibQuire.GuardianSet(a.guardian);
        emit LibQuire.PQThresholdSet(a.pqThreshold);
    }
}
