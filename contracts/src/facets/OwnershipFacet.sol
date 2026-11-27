// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC173} from "../interfaces/IDiamond.sol";
import {LibDiamond} from "../libraries/LibDiamond.sol";
import {LibPQ} from "../libraries/LibPQ.sol";

/// @title OwnershipFacet
/// @notice ERC-173 with a two-step handover. With PQ enabled, nominating a new owner needs a WOTS pre-authorisation.
contract OwnershipFacet is IERC173 {
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);

    error NotPendingOwner(address caller);

    function owner() external view override returns (address) {
        return LibDiamond.contractOwner();
    }

    function pendingOwner() external view returns (address) {
        return LibDiamond.diamondStorage().pendingOwner;
    }

    /// @notice Starts a handover; the nominee must call `acceptOwnership`.
    function transferOwnership(address _newOwner) external override {
        LibDiamond.enforceIsContractOwner();
        LibPQ.enforceAction(transferOwnershipActionHash(_newOwner));
        LibDiamond.diamondStorage().pendingOwner = _newOwner;
        emit OwnershipTransferStarted(LibDiamond.contractOwner(), _newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != LibDiamond.diamondStorage().pendingOwner) revert NotPendingOwner(msg.sender);
        LibDiamond.setContractOwner(msg.sender);
    }

    function transferOwnershipActionHash(address _newOwner) public pure returns (bytes32) {
        return keccak256(abi.encode("transferOwnership", _newOwner));
    }
}
