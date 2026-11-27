// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {LibWots} from "../../src/libraries/LibWots.sol";
import {LibQuire} from "../../src/libraries/LibQuire.sol";

/// @notice Test-side WOTS key tree + signer. Mirrors app/src/lib/pq/wots.ts byte for byte.
contract WotsSigner {
    bytes32 public immutable seed;
    bytes32 public immutable pubSeed;
    uint8 public immutable depth;
    bytes32[] internal leaves;
    bytes32 public root;

    constructor(bytes32 seed_, bytes32 pubSeed_, uint8 depth_) {
        seed = seed_;
        pubSeed = pubSeed_;
        depth = depth_;
        uint256 n = uint256(1) << depth_;
        for (uint32 i; i < n; i++) {
            leaves.push(leafOf(i));
        }
        root = _root();
    }

    function sk(uint32 leaf, uint8 i) public view returns (bytes32) {
        return keccak256(abi.encodePacked(seed, leaf, i));
    }

    function f(bytes32 x, uint32 leaf, uint8 chainIdx, uint8 step) public view returns (bytes32) {
        return keccak256(abi.encodePacked(pubSeed, leaf, chainIdx, step, x));
    }

    function leafOf(uint32 leaf) public view returns (bytes32) {
        bytes memory buf = abi.encodePacked(bytes1(0x00));
        for (uint8 i; i < 67; i++) {
            bytes32 x = sk(leaf, i);
            for (uint8 s; s < 15; s++) {
                x = f(x, leaf, i, s);
            }
            buf = abi.encodePacked(buf, x);
        }
        return keccak256(buf);
    }

    function _root() internal view returns (bytes32) {
        bytes32[] memory level = leaves;
        while (level.length > 1) {
            bytes32[] memory next = new bytes32[](level.length / 2);
            for (uint256 i; i < next.length; i++) {
                next[i] = keccak256(abi.encodePacked(bytes1(0x01), level[2 * i], level[2 * i + 1]));
            }
            level = next;
        }
        return level[0];
    }

    function proof(uint32 leaf) public view returns (bytes32[] memory p) {
        p = new bytes32[](depth);
        bytes32[] memory level = leaves;
        uint256 idx = leaf;
        for (uint256 d; d < depth; d++) {
            p[d] = level[idx ^ 1];
            bytes32[] memory next = new bytes32[](level.length / 2);
            for (uint256 i; i < next.length; i++) {
                next[i] = keccak256(abi.encodePacked(bytes1(0x01), level[2 * i], level[2 * i + 1]));
            }
            level = next;
            idx >>= 1;
        }
    }

    function sign(uint32 leaf, bytes32 digest) public view returns (LibQuire.PQSignature memory sig) {
        uint8[67] memory d = LibWots.digits(digest);
        sig.leafIndex = leaf;
        for (uint8 i; i < 67; i++) {
            bytes32 x = sk(leaf, i);
            for (uint8 s; s < d[i]; s++) {
                x = f(x, leaf, i, s);
            }
            sig.chains[i] = x;
        }
        sig.proof = proof(leaf);
    }
}
