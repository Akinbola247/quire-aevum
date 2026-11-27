// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IDiamondCut} from "../interfaces/IDiamond.sol";
import {LibDiamond} from "../libraries/LibDiamond.sol";
import {LibPQ} from "../libraries/LibPQ.sol";

/// @title DiamondCutFacet
/// @notice EIP-2535 upgrades. Once a post-quantum root is registered, every cut must also be pre-authorised
///         by a WOTS signature (`PQApprovalFacet.pqAuthorize(diamondCutActionHash(...))`), so a stolen ECDSA
///         owner key alone cannot swap in a malicious facet.
contract DiamondCutFacet is IDiamondCut {
    function diamondCut(FacetCut[] calldata _diamondCut, address _init, bytes calldata _calldata) external override {
        LibDiamond.enforceIsContractOwner();
        LibPQ.enforceAction(diamondCutActionHash(_diamondCut, _init, _calldata));
        LibDiamond.diamondCut(_diamondCut, _init, _calldata);
    }

    function diamondCutActionHash(FacetCut[] calldata _diamondCut, address _init, bytes calldata _calldata)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode("diamondCut", _diamondCut, _init, _calldata));
    }
}
