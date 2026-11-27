// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {QuireBase} from "./utils/QuireBase.sol";
import {LibQuire} from "../src/libraries/LibQuire.sol";
import {LibWots} from "../src/libraries/LibWots.sol";
import {BatchFacet} from "../src/facets/BatchFacet.sol";
import {LedgerFacet} from "../src/facets/LedgerFacet.sol";
import {PQApprovalFacet} from "../src/facets/PQApprovalFacet.sol";
import {WotsSigner} from "./utils/WotsSigner.sol";

/// @dev External wrapper so calldata-typed library functions can be exercised directly.
contract WotsHarness {
    function root(bytes32 digest, bytes32 pubSeed, uint32 leaf, bytes32[67] calldata chains, bytes32[] calldata proof)
        external
        pure
        returns (bytes32)
    {
        return LibWots.computeRoot(digest, pubSeed, leaf, chains, proof);
    }
}

contract PQTest is QuireBase {
    WotsSigner internal signer;
    WotsHarness internal harness;

    function setUp() public override {
        super.setUp();
        signer = _setupPq(3);
        harness = new WotsHarness();
    }

    function _bigBatch() internal returns (uint256 id, LibQuire.Line[] memory lines) {
        LibQuire.StageLine[] memory sl = new LibQuire.StageLine[](4);
        for (uint256 i; i < 4; i++) {
            sl[i] = _line(i, 4_000e6, string.concat("PQ-", vm.toString(i)));
        }
        id = _stage(sl);
        lines = _resolve(sl);
    }

    function test_ConfigStored() public view {
        (bytes32 root, bytes32 pubSeed, uint8 depth, uint64 epoch, uint128 threshold) =
            PQApprovalFacet(treasury).pqConfig();
        assertEq(root, signer.root());
        assertEq(pubSeed, signer.pubSeed());
        assertEq(depth, 3);
        assertEq(epoch, 1);
        assertEq(threshold, PQ_THRESHOLD);
    }

    function test_LargeBatchNeedsPq() public {
        (uint256 id, LibQuire.Line[] memory lines) = _bigBatch();
        assertTrue(BatchFacet(treasury).getBatch(id).pqRequired);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _approvalSig(id, deadline);
        LibQuire.PQSignature[] memory none = _noPq();
        vm.expectRevert(abi.encodeWithSelector(LibQuire.PQSignatureRequired.selector, 16_000e6, PQ_THRESHOLD));
        BatchFacet(treasury).executeBatch(id, lines, deadline, sig, none);
    }

    function test_LargeBatchWithPqExecutes() public {
        (uint256 id, LibQuire.Line[] memory lines) = _bigBatch();
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _approvalSig(id, deadline);
        LibQuire.PQSignature[] memory pq = _pqSign(signer, 5, id);
        uint256 g = gasleft();
        BatchFacet(treasury).executeBatch(id, lines, deadline, sig, pq);
        emit log_named_uint("executeBatch gas incl. WOTS verify, 4 lines", g - gasleft());
        assertTrue(PQApprovalFacet(treasury).isPqLeafUsed(1, 5));
        assertEq(token.balanceOf(vendorWallets[3]), 4_000e6);
    }

    function test_PqLeafCannotBeReused() public {
        (uint256 id, LibQuire.Line[] memory lines) = _bigBatch();
        uint256 deadline = block.timestamp + 1 hours;
        BatchFacet(treasury).executeBatch(id, lines, deadline, _approvalSig(id, deadline), _pqSign(signer, 2, id));

        vm.warp(vm.getBlockTimestamp() + 1 days);
        LibQuire.StageLine[] memory sl = new LibQuire.StageLine[](4);
        for (uint256 i; i < 4; i++) {
            sl[i] = _line(i, 4_000e6, string.concat("PQ2-", vm.toString(i)));
        }
        uint256 id2 = _stage(sl);
        LibQuire.Line[] memory lines2 = _resolve(sl);
        uint256 dl = vm.getBlockTimestamp() + 1 hours; // via-IR caches block.timestamp across vm.warp
        bytes memory sig2 = _approvalSig(id2, dl);
        LibQuire.PQSignature[] memory pq2 = _pqSign(signer, 2, id2);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.PQLeafUsed.selector, uint64(1), uint32(2)));
        BatchFacet(treasury).executeBatch(id2, lines2, dl, sig2, pq2);
    }

    function test_PqSignatureForOtherBatchFails() public {
        (uint256 id, LibQuire.Line[] memory lines) = _bigBatch();
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _approvalSig(id, deadline);
        LibQuire.PQSignature[] memory pq = new LibQuire.PQSignature[](1);
        pq[0] = signer.sign(1, keccak256("some other digest"));
        vm.expectRevert(LibQuire.PQBadProof.selector);
        BatchFacet(treasury).executeBatch(id, lines, deadline, sig, pq);
    }

    function test_PqBadProofLengthAndRange() public {
        (uint256 id, LibQuire.Line[] memory lines) = _bigBatch();
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _approvalSig(id, deadline);
        LibQuire.PQSignature[] memory pq = _pqSign(signer, 1, id);
        pq[0].proof = new bytes32[](2);
        vm.expectRevert(LibQuire.PQBadProof.selector);
        BatchFacet(treasury).executeBatch(id, lines, deadline, sig, pq);

        pq = _pqSign(signer, 1, id);
        pq[0].leafIndex = 8;
        vm.expectRevert(abi.encodeWithSelector(LibQuire.PQLeafOutOfRange.selector, uint32(8)));
        BatchFacet(treasury).executeBatch(id, lines, deadline, sig, pq);
    }

    function test_RootRotationNeedsOldTree() public {
        WotsSigner next = new WotsSigner(keccak256("seed-2"), keccak256("pub-2"), 2);
        (bytes32 nr, bytes32 ns) = (next.root(), next.pubSeed());
        bytes32 action = PQApprovalFacet(treasury).setPqRootActionHash(nr, ns, 2);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.PQActionNotAuthorized.selector, action));
        PQApprovalFacet(treasury).setPqRoot(nr, ns, 2);
        _pqAuthorize(signer, 7, action);
        vm.prank(owner);
        PQApprovalFacet(treasury).setPqRoot(nr, ns, 2);
        (,,, uint64 epoch,) = PQApprovalFacet(treasury).pqConfig();
        assertEq(epoch, 2);
    }

    function test_WeakeningThresholdNeedsPqButTighteningDoesNot() public {
        vm.prank(owner);
        PQApprovalFacet(treasury).setPqThreshold(1_000e6); // stricter
        bytes32 action = PQApprovalFacet(treasury).setPqThresholdActionHash(0);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.PQActionNotAuthorized.selector, action));
        PQApprovalFacet(treasury).setPqThreshold(0);
        _pqAuthorize(signer, 4, action);
        vm.prank(owner);
        PQApprovalFacet(treasury).setPqThreshold(0);
    }

    function test_LargeWithdrawNeedsPq() public {
        bytes32 action = LedgerFacet(treasury).withdrawActionHash(owner, 50_000e6);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.PQActionNotAuthorized.selector, action));
        LedgerFacet(treasury).withdraw(owner, 50_000e6);
        vm.prank(owner);
        LedgerFacet(treasury).withdraw(owner, 100e6); // below threshold
        _pqAuthorize(signer, 6, action);
        vm.prank(owner);
        LedgerFacet(treasury).withdraw(owner, 50_000e6);
        assertEq(token.balanceOf(owner), 50_100e6);
    }

    function testFuzz_WotsRoundTrip(bytes32 digest, uint8 leafSeed) public view {
        uint32 leaf = uint32(leafSeed % 8);
        LibQuire.PQSignature memory sig = signer.sign(leaf, digest);
        assertEq(harness.root(digest, signer.pubSeed(), leaf, sig.chains, sig.proof), signer.root());
    }

    function testFuzz_WotsRejectsOtherDigest(bytes32 digest, bytes32 other) public view {
        vm.assume(digest != other);
        LibQuire.PQSignature memory sig = signer.sign(0, digest);
        assertTrue(harness.root(other, signer.pubSeed(), 0, sig.chains, sig.proof) != signer.root());
    }

    function testFuzz_WotsRejectsTamperedChain(bytes32 digest, uint8 chainIdx, bytes32 noise) public view {
        vm.assume(noise != bytes32(0));
        LibQuire.PQSignature memory sig = signer.sign(0, digest);
        uint256 i = chainIdx % 67;
        sig.chains[i] = sig.chains[i] ^ noise;
        assertTrue(harness.root(digest, signer.pubSeed(), 0, sig.chains, sig.proof) != signer.root());
    }

    function test_WotsChecksumBlocksForwardForgery() public view {
        // Advancing every message chain by one step (what an attacker can do from a public signature)
        // must break the checksum chains, so the result never reaches the root.
        bytes32 digest = bytes32(0); // all digits zero: maximal checksum
        LibQuire.PQSignature memory sig = signer.sign(0, digest);
        bytes32 forged = bytes32(uint256(0x1111111111111111111111111111111111111111111111111111111111111111));
        for (uint8 i; i < 64; i++) {
            sig.chains[i] = signer.f(sig.chains[i], 0, i, 0);
        }
        assertTrue(harness.root(forged, signer.pubSeed(), 0, sig.chains, sig.proof) != signer.root());
    }
}
