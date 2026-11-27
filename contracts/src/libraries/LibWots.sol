// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title LibWots
/// @notice Winternitz one-time signature (WOTS, w = 16) verification with keccak256, plus a Merkle tree of
///         one-time public keys. Hash-based, so it stays sound against an adversary with a quantum computer
///         (security rests on keccak256 preimage/second-preimage resistance, not on discrete logs).
///
/// Parameters: n = 256-bit digest, w = 16 (4 bits per chain), len1 = 64 message chains, len2 = 3 checksum chains,
/// L = 67 chains, chain length 15.
///
/// Tweakable chain hash (WOTS+-style domain separation, defeats multi-target attacks across keys/chains/steps):
///     F(x, leaf, chain, step) = keccak256(pubSeed ‖ uint32 leaf ‖ uint8 chain ‖ uint8 step ‖ x)   (70 bytes)
/// Secret chain start (off-chain only): sk[leaf][i] = keccak256(secretSeed ‖ uint32 leaf ‖ uint8 i)
/// Public chain end: pk[i] = F^15 applied from step 0.
/// Leaf  = keccak256(0x00 ‖ pk[0] ‖ … ‖ pk[66])
/// Node  = keccak256(0x01 ‖ left ‖ right); position decided by leaf index bits (LSB first).
/// Digits: d[0..63] = 4-bit nibbles of the digest, most significant first;
///         csum = Σ (15 - d[i]); d[64] = csum >> 8 & 15, d[65] = csum >> 4 & 15, d[66] = csum & 15.
/// Signature chain i = F applied d[i] times from sk; the verifier finishes the remaining 15 - d[i] steps.
library LibWots {
    uint256 internal constant L = 67;
    uint256 internal constant CHAIN_END = 15;

    /// @notice Recomputes the Merkle root implied by a WOTS signature over `digest`.
    /// @dev Never reverts on bad input: a forged signature simply yields a different root.
    function computeRoot(
        bytes32 digest,
        bytes32 pubSeed,
        uint32 leafIndex,
        bytes32[67] calldata chains,
        bytes32[] calldata proof
    ) internal pure returns (bytes32 node) {
        bytes32 leaf = computeLeaf(digest, pubSeed, leafIndex, chains);
        node = leaf;
        uint256 idx = leafIndex;
        for (uint256 i; i < proof.length; i++) {
            bytes32 sib = proof[i];
            if (idx & 1 == 0) {
                node = keccak256(abi.encodePacked(bytes1(0x01), node, sib));
            } else {
                node = keccak256(abi.encodePacked(bytes1(0x01), sib, node));
            }
            idx >>= 1;
        }
    }

    function computeLeaf(bytes32 digest, bytes32 pubSeed, uint32 leafIndex, bytes32[67] calldata chains)
        internal
        pure
        returns (bytes32 leaf)
    {
        uint8[67] memory d = digits(digest);
        bytes memory pkConcat = new bytes(1 + 32 * L); // 0x00 prefix then 67 chain ends
        for (uint256 i; i < L; i++) {
            bytes32 end = chain(chains[i], pubSeed, leafIndex, uint8(i), d[i]);
            assembly {
                mstore(add(add(pkConcat, 33), mul(i, 32)), end)
            }
        }
        leaf = keccak256(pkConcat);
    }

    /// @notice Runs a chain from `start` to step 15.
    function chain(bytes32 x, bytes32 pubSeed, uint32 leafIndex, uint8 chainIdx, uint8 start)
        internal
        pure
        returns (bytes32 out)
    {
        out = x;
        assembly {
            let p := mload(0x40) // scratch beyond the free pointer; nothing allocates inside this block
            mstore(p, pubSeed)
            for { let step := start } lt(step, 15) { step := add(step, 1) } {
                mstore(add(p, 32), shl(224, leafIndex)) // bytes 32..35 = leaf (big-endian u32)
                mstore8(add(p, 36), chainIdx)
                mstore8(add(p, 37), step)
                mstore(add(p, 38), out)
                out := keccak256(p, 70)
            }
        }
    }

    function digits(bytes32 digest) internal pure returns (uint8[67] memory d) {
        uint256 h = uint256(digest);
        uint256 csum;
        for (uint256 i; i < 64; i++) {
            uint8 v = uint8((h >> (252 - 4 * i)) & 15);
            d[i] = v;
            csum += 15 - v;
        }
        d[64] = uint8((csum >> 8) & 15);
        d[65] = uint8((csum >> 4) & 15);
        d[66] = uint8(csum & 15);
    }
}
