// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {LibQuire} from "../libraries/LibQuire.sol";
import {LibPQ} from "../libraries/LibPQ.sol";

/// @title PQApprovalFacet
/// @notice Post-quantum co-signing. The owner registers the Merkle root of a tree of WOTS one-time public keys
///         (generated in the browser). Large batches and every authority-widening admin action then need a
///         WOTS signature from an unused leaf, so an attacker who breaks or steals the owner's ECDSA key can
///         at most approve sub-threshold batches to already-allowlisted, registry-resolved vendors.
contract PQApprovalFacet {
    uint8 internal constant MAX_DEPTH = 16;

    /// @notice First registration needs only the owner. Rotation needs a WOTS pre-authorisation from the old tree.
    function setPqRoot(bytes32 root, bytes32 pubSeed, uint8 depth) external {
        LibQuire.enforceOwner();
        LibQuire.Storage storage st = LibQuire.s();
        LibPQ.enforceAction(setPqRootActionHash(root, pubSeed, depth));
        if (root == bytes32(0) || depth == 0 || depth > MAX_DEPTH) revert LibQuire.InvalidConfig("pqRoot");
        st.pqRoot = root;
        st.pqPubSeed = pubSeed;
        st.pqDepth = depth;
        st.pqEpoch += 1;
        emit LibQuire.PQRootSet(root, pubSeed, depth, st.pqEpoch);
    }

    /// @notice Anyone may submit; the WOTS signature over `actionDigest(leaf, actionHash)` is the authority.
    function pqAuthorize(bytes32 actionHash, LibQuire.PQSignature calldata sig) external {
        LibPQ.verifyAndConsume(LibPQ.actionDigest(sig.leafIndex, actionHash), sig);
        LibQuire.s().pqAuthorized[actionHash] = true;
        emit LibQuire.PQActionAuthorized(actionHash, sig.leafIndex);
    }

    /// @notice Lowering the threshold (stricter) needs only the owner; raising or disabling needs PQ.
    function setPqThreshold(uint128 threshold) external {
        LibQuire.enforceOwner();
        LibQuire.Storage storage st = LibQuire.s();
        bool weaker = threshold == 0 || (st.pqThreshold != 0 && threshold > st.pqThreshold);
        if (weaker) LibPQ.enforceAction(setPqThresholdActionHash(threshold));
        st.pqThreshold = threshold;
        emit LibQuire.PQThresholdSet(threshold);
    }

    // ------------------------------------------------------------ views

    function pqConfig()
        external
        view
        returns (bytes32 root, bytes32 pubSeed, uint8 depth, uint64 epoch, uint128 threshold)
    {
        LibQuire.Storage storage st = LibQuire.s();
        return (st.pqRoot, st.pqPubSeed, st.pqDepth, st.pqEpoch, st.pqThreshold);
    }

    function isPqLeafUsed(uint64 epoch, uint32 leafIndex) external view returns (bool) {
        return LibPQ.isUsed(epoch, leafIndex);
    }

    function pqBatchDigest(uint32 leafIndex, uint256 batchId) external view returns (bytes32) {
        LibQuire.Batch storage b = LibQuire.s().batches[batchId];
        return LibPQ.batchDigest(leafIndex, batchId, b.linesHash, b.total);
    }

    function pqActionDigest(uint32 leafIndex, bytes32 actionHash) external view returns (bytes32) {
        return LibPQ.actionDigest(leafIndex, actionHash);
    }

    function isPqAuthorized(bytes32 actionHash) external view returns (bool) {
        return LibQuire.s().pqAuthorized[actionHash];
    }

    function setPqRootActionHash(bytes32 root, bytes32 pubSeed, uint8 depth) public pure returns (bytes32) {
        return keccak256(abi.encode("setPqRoot", root, pubSeed, depth));
    }

    function setPqThresholdActionHash(uint128 threshold) public pure returns (bytes32) {
        return keccak256(abi.encode("setPqThreshold", threshold));
    }
}
