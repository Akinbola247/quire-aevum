// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {LibQuire} from "./LibQuire.sol";
import {LibWots} from "./LibWots.sol";

/// @title LibPQ
/// @notice Post-quantum co-signature checks for the treasury: domain separation, one-time key consumption.
library LibPQ {
    bytes32 internal constant BATCH_TAG = keccak256("QUIRE_PQ_BATCH_V1");
    bytes32 internal constant ACTION_TAG = keccak256("QUIRE_PQ_ACTION_V1");

    function batchDigest(uint32 leafIndex, uint256 batchId, bytes32 linesHash, uint256 total)
        internal
        view
        returns (bytes32)
    {
        LibQuire.Storage storage st = LibQuire.s();
        return keccak256(
            abi.encode(BATCH_TAG, block.chainid, address(this), st.pqEpoch, leafIndex, batchId, linesHash, total)
        );
    }

    function actionDigest(uint32 leafIndex, bytes32 actionHash) internal view returns (bytes32) {
        LibQuire.Storage storage st = LibQuire.s();
        return keccak256(abi.encode(ACTION_TAG, block.chainid, address(this), st.pqEpoch, leafIndex, actionHash));
    }

    function isUsed(uint64 epoch, uint32 leafIndex) internal view returns (bool) {
        return (LibQuire.s().pqUsed[epoch][leafIndex >> 8] >> (leafIndex & 255)) & 1 == 1;
    }

    /// @notice Verifies `sig` over `digest` against the registered root and burns the one-time key.
    function verifyAndConsume(bytes32 digest, LibQuire.PQSignature calldata sig) internal {
        LibQuire.Storage storage st = LibQuire.s();
        if (st.pqRoot == bytes32(0)) revert LibQuire.PQRootNotSet();
        if (sig.leafIndex >= (uint256(1) << st.pqDepth)) revert LibQuire.PQLeafOutOfRange(sig.leafIndex);
        if (sig.proof.length != st.pqDepth) revert LibQuire.PQBadProof();
        uint64 epoch = st.pqEpoch;
        if (isUsed(epoch, sig.leafIndex)) revert LibQuire.PQLeafUsed(epoch, sig.leafIndex);
        bytes32 root = LibWots.computeRoot(digest, st.pqPubSeed, sig.leafIndex, sig.chains, sig.proof);
        if (root != st.pqRoot) revert LibQuire.PQBadProof();
        st.pqUsed[epoch][sig.leafIndex >> 8] |= uint256(1) << (sig.leafIndex & 255);
        emit LibQuire.PQKeyConsumed(epoch, sig.leafIndex, digest);
    }

    /// @notice When PQ is enabled, an admin action must have been pre-authorised with a WOTS signature.
    ///         Before a root is registered the owner's ECDSA key alone is sufficient (bootstrap).
    function enforceAction(bytes32 actionHash) internal {
        LibQuire.Storage storage st = LibQuire.s();
        if (st.pqRoot == bytes32(0)) return;
        if (!st.pqAuthorized[actionHash]) revert LibQuire.PQActionNotAuthorized(actionHash);
        delete st.pqAuthorized[actionHash];
    }
}
