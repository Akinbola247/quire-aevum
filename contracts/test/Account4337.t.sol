// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {QuireBase} from "./utils/QuireBase.sol";
import {LibQuire} from "../src/libraries/LibQuire.sol";
import {AccountFacet, PackedUserOperation} from "../src/facets/AccountFacet.sol";
import {BatchFacet} from "../src/facets/BatchFacet.sol";
import {MandateFacet} from "../src/facets/MandateFacet.sol";
import {PauseFacet} from "../src/facets/PauseFacet.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

contract Account4337Test is QuireBase {
    function _op(bytes memory callData, uint256 pk, bytes32 opHash) internal pure returns (PackedUserOperation memory op) {
        op.callData = callData;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, MessageHashUtils.toEthSignedMessageHash(opHash));
        op.signature = abi.encodePacked(r, s, v);
    }

    function _stageCall() internal view returns (bytes memory) {
        return abi.encodeCall(BatchFacet.stageBatchFor, (agentKey, _one(_line(0, 10e6, "4337-1")), "quire:4337"));
    }

    function test_ValidUserOpReturnsMandateWindow() public {
        bytes32 h = keccak256("op");
        PackedUserOperation memory op = _op(_stageCall(), agentPk, h);
        vm.prank(ENTRY_POINT);
        uint256 vd = AccountFacet(treasury).validateUserOp(op, h, 0);
        LibQuire.Mandate memory m = MandateFacet(treasury).getMandate(mandateId);
        assertEq(vd & 1, 0, "sig ok");
        assertEq(uint48(vd >> 160), m.expiry, "validUntil");
        assertEq(uint48(vd >> 208), m.validAfter, "validAfter");
    }

    function test_WrongSignerFails() public {
        bytes32 h = keccak256("op");
        PackedUserOperation memory op = _op(_stageCall(), fraudPk, h);
        vm.prank(ENTRY_POINT);
        assertEq(AccountFacet(treasury).validateUserOp(op, h, 0), 1);
    }

    function test_OtherSelectorsAreRefused() public {
        bytes32 h = keccak256("op");
        bytes memory call = abi.encodeCall(MandateFacet.revokeSelf, ("x"));
        PackedUserOperation memory op = _op(call, agentPk, h);
        vm.prank(ENTRY_POINT);
        assertEq(AccountFacet(treasury).validateUserOp(op, h, 0), 1);
    }

    function test_RevokedOrPausedFails() public {
        bytes32 h = keccak256("op");
        PackedUserOperation memory op = _op(_stageCall(), agentPk, h);
        vm.prank(guardian);
        PauseFacet(treasury).pause();
        vm.prank(ENTRY_POINT);
        assertEq(AccountFacet(treasury).validateUserOp(op, h, 0), 1);
        vm.prank(owner);
        PauseFacet(treasury).unpause();
        vm.prank(guardian);
        MandateFacet(treasury).revokeMandate(mandateId, "x");
        vm.prank(ENTRY_POINT);
        assertEq(AccountFacet(treasury).validateUserOp(op, h, 0), 1);
    }

    function test_OnlyEntryPointValidates() public {
        bytes32 h = keccak256("op");
        PackedUserOperation memory op = _op(_stageCall(), agentPk, h);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.NotEntryPoint.selector, address(this)));
        AccountFacet(treasury).validateUserOp(op, h, 0);
    }

    function test_PrefundPaidToEntryPoint() public {
        vm.deal(treasury, 1 ether);
        bytes32 h = keccak256("op");
        PackedUserOperation memory op = _op(_stageCall(), agentPk, h);
        vm.prank(ENTRY_POINT);
        AccountFacet(treasury).validateUserOp(op, h, 0.01 ether);
        assertEq(ENTRY_POINT.balance, 0.01 ether);
    }

    function test_StageBatchForOnlyFromEntryPoint() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 10e6, "4337-1"));
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.NotEntryPoint.selector, agentKey));
        BatchFacet(treasury).stageBatchFor(agentKey, sl, "");
        vm.prank(ENTRY_POINT);
        uint256 id = BatchFacet(treasury).stageBatchFor(agentKey, sl, "");
        assertEq(BatchFacet(treasury).getBatch(id).stagedBy, agentKey);
    }
}
