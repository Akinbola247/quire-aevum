// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {LibWots} from "../src/libraries/LibWots.sol";
import {WotsSigner} from "./utils/WotsSigner.sol";

contract VectorHarness {
    function root(bytes32 digest, bytes32 pubSeed, uint32 leaf, bytes32[67] calldata chains, bytes32[] calldata proof)
        external
        pure
        returns (bytes32)
    {
        return LibWots.computeRoot(digest, pubSeed, leaf, chains, proof);
    }
}

/// @notice The browser signer (app/src/lib/pq/wots.ts) and the Solidity verifier agree byte for byte.
contract WotsVectorTest is Test {
    using stdJson for string;

    function test_BrowserSignatureVerifiesOnChain() public {
        string memory json = vm.readFile("test/vectors/wots.json");
        bytes32 root = json.readBytes32(".root");
        bytes32 pubSeed = json.readBytes32(".pubSeed");
        bytes32 digest = json.readBytes32(".digest");
        uint32 leaf = uint32(json.readUint(".leafIndex"));
        bytes32[] memory c = json.readBytes32Array(".chains");
        bytes32[] memory proof = json.readBytes32Array(".proof");
        bytes32[67] memory chains;
        for (uint256 i; i < 67; i++) {
            chains[i] = c[i];
        }
        VectorHarness h = new VectorHarness();
        assertEq(h.root(digest, pubSeed, leaf, chains, proof), root, "TS signature must verify in Solidity");

        // and the Solidity key generator derives the same tree from the same seeds
        WotsSigner s = new WotsSigner(keccak256("test-seed"), keccak256("test-pub-seed"), 3);
        assertEq(s.root(), root, "same seeds, same root in TS and Solidity");
    }
}
