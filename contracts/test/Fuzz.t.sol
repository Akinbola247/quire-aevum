// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {QuireBase} from "./utils/QuireBase.sol";
import {LibQuire} from "../src/libraries/LibQuire.sol";
import {BatchFacet} from "../src/facets/BatchFacet.sol";
import {MandateFacet} from "../src/facets/MandateFacet.sol";

contract FuzzTest is QuireBase {
    function testFuzz_PerTxCapIsExact(uint256 amount) public {
        amount = bound(amount, 1, uint256(PER_TX) * 4);
        LibQuire.StageLine[] memory sl = _one(_line(0, amount, "F-1"));
        if (amount > PER_TX) {
            vm.prank(agentKey);
            vm.expectRevert(abi.encodeWithSelector(LibQuire.PerTxCapExceeded.selector, 0, amount, PER_TX));
            BatchFacet(treasury).stageBatch(sl, "");
        } else {
            uint256 id = _stage(sl);
            _execute(id, _resolve(sl));
            assertEq(token.balanceOf(vendorWallets[0]), amount);
        }
    }

    function testFuzz_NonAllowlistedPayeeAlwaysReverts(uint256 payeeId) public {
        vm.assume(!MandateFacet(treasury).isPayeeAllowed(mandateId, payeeId));
        LibQuire.StageLine memory l = LibQuire.StageLine(payeeId, 1e6, keccak256(abi.encode(payeeId)), bytes32("X"));
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.PayeeNotAllowed.selector, 0, payeeId));
        BatchFacet(treasury).stageBatch(_one(l), "");
    }

    function testFuzz_OnlyTheKeyCanStage(address caller) public {
        vm.assume(caller != agentKey && caller != address(0));
        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.NoActiveMandate.selector, caller));
        BatchFacet(treasury).stageBatch(_one(_line(0, 1e6, "F-2")), "");
    }

    function testFuzz_OnlyOwnerSignatureApproves(uint256 pk) public {
        pk = bound(pk, 1, 115792089237316195423570985008687907852837564279074904382605163141518161494336);
        vm.assume(pk != ownerPk);
        LibQuire.StageLine[] memory sl = _one(_line(0, 1e6, "F-3"));
        uint256 id = _stage(sl);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _approvalSigBy(pk, id, deadline);
        LibQuire.Line[] memory lines = _resolve(sl);
        LibQuire.PQSignature[] memory noPq = _noPq();
        vm.expectRevert(abi.encodeWithSelector(LibQuire.BadApprovalSignature.selector, vm.addr(pk)));
        BatchFacet(treasury).executeBatch(id, lines, deadline, sig, noPq);
    }

    function testFuzz_DailyCapHoldsOverSequences(uint256[8] memory amounts, uint8 warps) public {
        uint256 spentThisWindow;
        uint256 windowStart = block.timestamp;
        for (uint256 i; i < amounts.length; i++) {
            if ((warps >> i) & 1 == 1) vm.warp(vm.getBlockTimestamp() + 13 hours);
            if (vm.getBlockTimestamp() >= windowStart + 1 days) {
                windowStart = vm.getBlockTimestamp();
                spentThisWindow = 0;
            }
            uint256 amount = bound(amounts[i], 1, PER_TX);
            LibQuire.StageLine[] memory sl = _one(_line(i % 5, amount, string.concat("SEQ-", vm.toString(i))));
            uint256 remaining = MandateFacet(treasury).remainingToday(mandateId);
            if (amount > remaining) {
                vm.prank(agentKey);
                vm.expectRevert();
                BatchFacet(treasury).stageBatch(sl, "");
                continue;
            }
            uint256 id = _stage(sl);
            _execute(id, _resolve(sl));
            spentThisWindow += amount;
            assertLe(MandateFacet(treasury).getMandate(mandateId).spentInWindow, DAILY);
        }
    }
}
