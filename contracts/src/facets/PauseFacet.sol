// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {LibQuire} from "../libraries/LibQuire.sol";

/// @title PauseFacet
/// @notice Emergency brake. The guardian (e.g. a second device or a security officer) can pause staging and
///         execution and revoke mandates, but can never move funds. Only the owner can unpause.
contract PauseFacet {
    function pause() external {
        LibQuire.enforceGuardianOrOwner();
        LibQuire.s().paused = true;
        emit LibQuire.PausedSet(true, msg.sender);
    }

    function unpause() external {
        LibQuire.enforceOwner();
        LibQuire.s().paused = false;
        emit LibQuire.PausedSet(false, msg.sender);
    }

    function setGuardian(address guardian_) external {
        LibQuire.enforceOwner();
        LibQuire.s().guardian = guardian_;
        emit LibQuire.GuardianSet(guardian_);
    }

    function paused() external view returns (bool) {
        return LibQuire.s().paused;
    }

    function guardian() external view returns (address) {
        return LibQuire.s().guardian;
    }
}
