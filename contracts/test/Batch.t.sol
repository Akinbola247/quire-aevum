// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {QuireBase} from "./utils/QuireBase.sol";
import {Vm} from "forge-std/Vm.sol";
import {LibQuire} from "../src/libraries/LibQuire.sol";
import {MandateFacet} from "../src/facets/MandateFacet.sol";
import {BatchFacet} from "../src/facets/BatchFacet.sol";
import {LedgerFacet} from "../src/facets/LedgerFacet.sol";
import {PauseFacet} from "../src/facets/PauseFacet.sol";

contract BatchTest is QuireBase {
    // ------------------------------------------------------------ staging

    function test_StageResolvesPayeeFromRegistry() public {
        LibQuire.StageLine[] memory sl = _two(_line(0, 1_240e6, "INV-1001"), _line(1, 980e6, "INV-77"));
        vm.recordLogs();
        uint256 id = _stage(sl);
        LibQuire.Batch memory b = BatchFacet(treasury).getBatch(id);
        assertEq(uint8(b.status), uint8(LibQuire.BatchStatus.Staged));
        assertEq(b.total, 2_220e6);
        assertEq(b.lineCount, 2);
        assertEq(b.stagedBy, agentKey);
        assertEq(b.linesHash, keccak256(abi.encode(_resolve(sl))));
        assertFalse(b.pqRequired);
        (LibQuire.InvoiceStatus st, uint64 bid) = LedgerFacet(treasury).invoiceStatus(sl[0].invoiceHash);
        assertEq(uint8(st), uint8(LibQuire.InvoiceStatus.Staged));
        assertEq(bid, id);

        // ERC-8004 validation request opened for the agent, with the treasury as validator
        bytes32 req = BatchFacet(treasury).validationRequestHash(id, b.linesHash);
        (address validator, uint256 aid,,,,) = validation.getValidationStatus(req);
        assertEq(validator, treasury);
        assertEq(aid, agentId);
    }

    function test_StageRevertsWithoutMandate() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.NoActiveMandate.selector, stranger));
        BatchFacet(treasury).stageBatch(_one(_line(0, 1e6, "A")), "");
    }

    function test_StageRevertsWhenExpired() public {
        vm.warp(vm.getBlockTimestamp() + 31 days);
        LibQuire.Mandate memory m = MandateFacet(treasury).getMandate(mandateId);
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.MandateExpired.selector, mandateId, m.expiry));
        BatchFacet(treasury).stageBatch(_one(_line(0, 1e6, "A")), "");
    }

    function test_StageRevertsBeforeValidAfter() public {
        vm.prank(owner);
        MandateFacet(treasury).revokeMandate(mandateId, "rotate");
        MandateFacet.MandateParams memory p = _params(agentKey, agentId, 0, vendorIds);
        p.validAfter = uint64(block.timestamp + 1 days);
        vm.prank(owner);
        uint256 id2 = MandateFacet(treasury).grantMandate(p);
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.MandateNotYetValid.selector, id2, p.validAfter));
        BatchFacet(treasury).stageBatch(_one(_line(0, 1e6, "A")), "");
    }

    function test_StageRevertsOnEmptyAndTooMany() public {
        vm.prank(agentKey);
        vm.expectRevert(LibQuire.EmptyBatch.selector);
        BatchFacet(treasury).stageBatch(new LibQuire.StageLine[](0), "");

        LibQuire.StageLine[] memory many = new LibQuire.StageLine[](17);
        for (uint256 i; i < 17; i++) {
            many[i] = _line(i % 5, 1e6, vm.toString(i));
        }
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.TooManyLines.selector, 17, 16));
        BatchFacet(treasury).stageBatch(many, "");
    }

    function test_StageRevertsOnZeroAmount() public {
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.ZeroAmount.selector, 0));
        BatchFacet(treasury).stageBatch(_one(_line(0, 0, "A")), "");
    }

    function test_StageRevertsOverPerTxCap() public {
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.PerTxCapExceeded.selector, 0, PER_TX + 1, PER_TX));
        BatchFacet(treasury).stageBatch(_one(_line(0, PER_TX + 1, "A")), "");
    }

    function test_StageRevertsOverDailyCap() public {
        LibQuire.StageLine[] memory sl = new LibQuire.StageLine[](5);
        for (uint256 i; i < 5; i++) {
            sl[i] = _line(i, PER_TX, string.concat("BIG-", vm.toString(i)));
        }
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.DailyCapExceeded.selector, 5 * uint256(PER_TX), DAILY));
        BatchFacet(treasury).stageBatch(sl, "");
    }

    function test_InjectedPayeeIsRejectedByAllowlist() public {
        // A prompt-injected model that stages the fraudster's own ERC-8004 identity still cannot pay it.
        LibQuire.StageLine memory l = LibQuire.StageLine(fraudId, 4_999e6, keccak256("x"), bytes32("URGENT"));
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.PayeeNotAllowed.selector, 0, fraudId));
        BatchFacet(treasury).stageBatch(_one(l), "");
    }

    function test_UnregisteredPayeeReverts() public {
        uint256 ghost = 999;
        uint256[] memory add = new uint256[](1);
        add[0] = ghost;
        vm.prank(owner);
        MandateFacet(treasury).updatePayees(mandateId, add, new uint256[](0));
        LibQuire.StageLine memory l = LibQuire.StageLine(ghost, 1e6, keccak256("g"), bytes32("G"));
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.PayeeNotRegistered.selector, 0, ghost));
        BatchFacet(treasury).stageBatch(_one(l), "");
    }

    function test_DuplicateInvoiceInSameBatchReverts() public {
        LibQuire.StageLine memory l = _line(0, 10e6, "INV-9");
        vm.prank(agentKey);
        vm.expectRevert(
            abi.encodeWithSelector(LibQuire.DuplicateInvoice.selector, 1, l.invoiceHash, LibQuire.InvoiceStatus.Staged)
        );
        BatchFacet(treasury).stageBatch(_two(l, l), "");
    }

    function test_DuplicateInvoiceAcrossBatchesReverts() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 10e6, "INV-9"));
        uint256 id = _stage(sl);
        _execute(id, _resolve(sl));
        vm.prank(agentKey);
        vm.expectRevert(
            abi.encodeWithSelector(LibQuire.DuplicateInvoice.selector, 0, sl[0].invoiceHash, LibQuire.InvoiceStatus.Settled)
        );
        BatchFacet(treasury).stageBatch(sl, "");
    }

    function test_BlockedInvoiceCannotBeStaged() public {
        LibQuire.StageLine memory l = _line(2, 10e6, "INV-FRAUD");
        vm.prank(owner);
        LedgerFacet(treasury).blockInvoice(l.invoiceHash, "bank details changed by email");
        vm.prank(agentKey);
        vm.expectRevert(
            abi.encodeWithSelector(LibQuire.DuplicateInvoice.selector, 0, l.invoiceHash, LibQuire.InvoiceStatus.Blocked)
        );
        BatchFacet(treasury).stageBatch(_one(l), "");
    }

    function test_PausedBlocksStageAndExecute() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 10e6, "P-1"));
        uint256 id = _stage(sl);
        vm.prank(guardian);
        PauseFacet(treasury).pause();
        vm.prank(agentKey);
        vm.expectRevert(LibQuire.Paused.selector);
        BatchFacet(treasury).stageBatch(_one(_line(0, 10e6, "P-2")), "");
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _approvalSig(id, deadline);
        LibQuire.Line[] memory lines = _resolve(sl);
        LibQuire.PQSignature[] memory noPq = _noPq();
        vm.expectRevert(LibQuire.Paused.selector);
        BatchFacet(treasury).executeBatch(id, lines, deadline, sig, noPq);
    }

    // ------------------------------------------------------------ execution

    function test_ExecuteWithOwnerSignature() public {
        LibQuire.StageLine[] memory sl = _two(_line(0, 1_240e6, "INV-1001"), _line(1, 980e6, "INV-77"));
        uint256 id = _stage(sl);
        LibQuire.Line[] memory lines = _resolve(sl);
        uint256 before = token.balanceOf(treasury);

        vm.recordLogs();
        _execute(id, lines);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(token.balanceOf(vendorWallets[0]), 1_240e6);
        assertEq(token.balanceOf(vendorWallets[1]), 980e6);
        assertEq(token.balanceOf(treasury), before - 2_220e6);
        assertEq(uint8(BatchFacet(treasury).getBatch(id).status), uint8(LibQuire.BatchStatus.Executed));
        (LibQuire.InvoiceStatus st,) = LedgerFacet(treasury).invoiceStatus(sl[0].invoiceHash);
        assertEq(uint8(st), uint8(LibQuire.InvoiceStatus.Settled));
        assertEq(MandateFacet(treasury).remainingToday(mandateId), DAILY - 2_220e6);

        uint256 settled;
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].topics[0] == LibQuire.PaymentSettled.selector) settled++;
        }
        assertEq(settled, 2);

        LedgerFacet.Totals memory t = LedgerFacet(treasury).totals();
        assertEq(t.totalSettled, 2_220e6);
        assertEq(t.paymentsSettled, 2);
        assertEq(LedgerFacet(treasury).vendorStats(vendorIds[0]).payments, 1);
    }

    function test_ExecuteWritesErc8004ReputationAndValidation() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 1_240e6, "INV-1001"));
        uint256 id = _stage(sl);
        _execute(id, _resolve(sl));

        address[] memory clients = new address[](1);
        clients[0] = treasury;
        (uint64 count, int128 value, uint8 dec) = reputation.getSummary(vendorIds[0], clients, "quire.settled", "");
        assertEq(count, 1);
        assertEq(value, int128(1_240e6));
        assertEq(dec, 6);

        bytes32 req = BatchFacet(treasury).validationRequestHash(id, BatchFacet(treasury).getBatch(id).linesHash);
        (,, uint8 response,, string memory tag,) = validation.getValidationStatus(req);
        assertEq(response, 100);
        assertEq(tag, "quire.batch");
        address[] memory validators = new address[](1);
        validators[0] = treasury;
        (uint64 n, uint8 avg) = validation.getSummary(agentId, validators, "");
        assertEq(n, 1);
        assertEq(avg, 100);
    }

    function test_ExecuteWithOnChainApproval() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 50e6, "A-1"));
        uint256 id = _stage(sl);
        vm.prank(owner);
        BatchFacet(treasury).approveBatch(id);
        vm.prank(agentKey);
        BatchFacet(treasury).executeBatch(id, _resolve(sl), 0, "", _noPq());
        assertEq(token.balanceOf(vendorWallets[0]), 50e6);
    }

    function test_AgentCannotApproveItself() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 50e6, "A-1"));
        uint256 id = _stage(sl);
        vm.prank(agentKey);
        vm.expectRevert();
        BatchFacet(treasury).approveBatch(id);

        uint256 deadline = block.timestamp + 1 hours;
        bytes memory forged = _approvalSigBy(agentPk, id, deadline);
        LibQuire.Line[] memory lines = _resolve(sl);
        LibQuire.PQSignature[] memory noPq = _noPq();
        vm.expectRevert(abi.encodeWithSelector(LibQuire.BadApprovalSignature.selector, agentKey));
        BatchFacet(treasury).executeBatch(id, lines, deadline, forged, noPq);
    }

    function test_ExecuteWithoutApprovalReverts() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 50e6, "A-1"));
        uint256 id = _stage(sl);
        LibQuire.Line[] memory lines = _resolve(sl);
        LibQuire.PQSignature[] memory noPq = _noPq();
        vm.expectRevert(abi.encodeWithSelector(LibQuire.ApprovalRequired.selector, id));
        BatchFacet(treasury).executeBatch(id, lines, 0, "", noPq);
    }

    function test_ExpiredApprovalReverts() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 50e6, "A-1"));
        uint256 id = _stage(sl);
        uint256 deadline = block.timestamp + 10;
        bytes memory sig = _approvalSig(id, deadline);
        vm.warp(deadline + 1);
        LibQuire.Line[] memory lines = _resolve(sl);
        LibQuire.PQSignature[] memory noPq = _noPq();
        vm.expectRevert(abi.encodeWithSelector(LibQuire.ApprovalExpired.selector, deadline));
        BatchFacet(treasury).executeBatch(id, lines, deadline, sig, noPq);
    }

    function test_AutoApproveUnderLimit() public {
        vm.prank(owner);
        MandateFacet(treasury).revokeMandate(mandateId, "rotate");
        _grant(agentKey, agentId, 100e6, vendorIds);
        LibQuire.StageLine[] memory sl = _one(_line(0, 99e6, "SMALL-1"));
        uint256 id = _stage(sl);
        vm.prank(agentKey);
        BatchFacet(treasury).executeBatch(id, _resolve(sl), 0, "", _noPq());
        assertEq(token.balanceOf(vendorWallets[0]), 99e6);

        LibQuire.StageLine[] memory big = _one(_line(0, 101e6, "BIG-1"));
        uint256 id2 = _stage(big);
        LibQuire.Line[] memory lines = _resolve(big);
        LibQuire.PQSignature[] memory noPq = _noPq();
        vm.expectRevert(abi.encodeWithSelector(LibQuire.ApprovalRequired.selector, id2));
        BatchFacet(treasury).executeBatch(id2, lines, 0, "", noPq);
    }

    function test_TamperedLinesRevert() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 50e6, "A-1"));
        uint256 id = _stage(sl);
        LibQuire.Line[] memory lines = _resolve(sl);
        lines[0].payee = fraudster; // try to redirect at execution time
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _approvalSig(id, deadline);
        LibQuire.PQSignature[] memory noPq = _noPq();
        vm.expectRevert(abi.encodeWithSelector(LibQuire.LinesMismatch.selector, id));
        BatchFacet(treasury).executeBatch(id, lines, deadline, sig, noPq);
    }

    function test_VendorWalletChangeAfterStagingHoldsBatch() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 50e6, "A-1"));
        uint256 id = _stage(sl);
        LibQuire.Line[] memory lines = _resolve(sl);

        // vendor 0's identity is "updated" to a new wallet (e.g. its key was phished) after staging
        uint256 newPk = 0xD00D;
        address newWallet = vm.addr(newPk);
        uint256 deadline = block.timestamp + 4 minutes;
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("AgentWalletSet(uint256 agentId,address newWallet,address owner,uint256 deadline)"),
                vendorIds[0],
                newWallet,
                vendorWallets[0],
                deadline
            )
        );
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("ERC8004IdentityRegistry"),
                keccak256("1"),
                block.chainid,
                address(identity)
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(newPk, keccak256(abi.encodePacked("\x19\x01", domain, structHash)));
        vm.prank(vendorWallets[0]);
        identity.setAgentWallet(vendorIds[0], newWallet, deadline, abi.encodePacked(r, s, v));

        uint256 d2 = block.timestamp + 1 hours;
        bytes memory sig = _approvalSig(id, d2);
        LibQuire.PQSignature[] memory noPq = _noPq();
        vm.expectRevert(
            abi.encodeWithSelector(LibQuire.PayeeWalletChanged.selector, 0, vendorIds[0], vendorWallets[0], newWallet)
        );
        BatchFacet(treasury).executeBatch(id, lines, d2, sig, noPq);
    }

    function test_RevocationKillsPendingBatch() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 50e6, "A-1"));
        uint256 id = _stage(sl);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _approvalSig(id, deadline);
        vm.prank(guardian);
        MandateFacet(treasury).revokeMandate(mandateId, "key leaked");
        LibQuire.Line[] memory lines = _resolve(sl);
        LibQuire.PQSignature[] memory noPq = _noPq();
        vm.expectRevert(abi.encodeWithSelector(LibQuire.MandateRevoked.selector, mandateId));
        BatchFacet(treasury).executeBatch(id, lines, deadline, sig, noPq);
    }

    function test_CannotExecuteTwice() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 50e6, "A-1"));
        uint256 id = _stage(sl);
        LibQuire.Line[] memory lines = _resolve(sl);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _approvalSig(id, deadline);
        BatchFacet(treasury).executeBatch(id, lines, deadline, sig, _noPq());
        LibQuire.PQSignature[] memory noPq = _noPq();
        vm.expectRevert(abi.encodeWithSelector(LibQuire.BadBatchStatus.selector, id, LibQuire.BatchStatus.Executed));
        BatchFacet(treasury).executeBatch(id, lines, deadline, sig, noPq);
        assertEq(token.balanceOf(vendorWallets[0]), 50e6);
    }

    function test_BatchExpires() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 50e6, "A-1"));
        uint256 id = _stage(sl);
        uint64 exp = BatchFacet(treasury).getBatch(id).expiresAt;
        vm.warp(exp);
        LibQuire.Line[] memory lines = _resolve(sl);
        LibQuire.PQSignature[] memory noPq = _noPq();
        vm.expectRevert(abi.encodeWithSelector(LibQuire.BatchExpired.selector, id, exp));
        BatchFacet(treasury).executeBatch(id, lines, 0, "", noPq);
    }

    function test_InsufficientBalance() public {
        vm.prank(owner);
        LedgerFacet(treasury).withdraw(owner, 99_990e6);
        LibQuire.StageLine[] memory sl = _one(_line(0, 50e6, "A-1"));
        uint256 id = _stage(sl);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _approvalSig(id, deadline);
        LibQuire.Line[] memory lines = _resolve(sl);
        LibQuire.PQSignature[] memory noPq = _noPq();
        vm.expectRevert(abi.encodeWithSelector(LibQuire.InsufficientTreasuryBalance.selector, 50e6, 10e6));
        BatchFacet(treasury).executeBatch(id, lines, deadline, sig, noPq);
    }

    function test_DailyWindowRolls() public {
        // two sub-PQ-threshold batches of 10k exhaust the 20k daily cap
        for (uint256 b; b < 2; b++) {
            LibQuire.StageLine[] memory sl = new LibQuire.StageLine[](2);
            for (uint256 i; i < 2; i++) {
                sl[i] = _line(i + 2 * b, PER_TX, string.concat("D1-", vm.toString(b), "-", vm.toString(i)));
            }
            uint256 id = _stage(sl);
            _execute(id, _resolve(sl));
        }
        assertEq(MandateFacet(treasury).remainingToday(mandateId), 0);

        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.DailyCapExceeded.selector, 1e6, 0));
        BatchFacet(treasury).stageBatch(_one(_line(0, 1e6, "D1-X")), "");

        vm.warp(vm.getBlockTimestamp() + 1 days);
        assertEq(MandateFacet(treasury).remainingToday(mandateId), DAILY);
        LibQuire.StageLine[] memory s2 = _one(_line(0, 1e6, "D2-1"));
        uint256 id2 = _stage(s2);
        _execute(id2, _resolve(s2));
    }

    // ------------------------------------------------------------ reject / cancel

    function test_RejectReleasesInvoicesAndRecordsValidation() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 50e6, "A-1"));
        uint256 id = _stage(sl);
        LibQuire.Line[] memory lines = _resolve(sl);
        vm.prank(owner);
        BatchFacet(treasury).rejectBatch(id, lines, "amount looks wrong");
        assertEq(uint8(BatchFacet(treasury).getBatch(id).status), uint8(LibQuire.BatchStatus.Rejected));
        (LibQuire.InvoiceStatus st,) = LedgerFacet(treasury).invoiceStatus(sl[0].invoiceHash);
        assertEq(uint8(st), uint8(LibQuire.InvoiceStatus.None));
        bytes32 req = BatchFacet(treasury).validationRequestHash(id, BatchFacet(treasury).getBatch(id).linesHash);
        (,, uint8 response,,,) = validation.getValidationStatus(req);
        assertEq(response, 0);
        // the corrected invoice can be staged again
        _stage(sl);
    }

    function test_AgentCanWithdrawOwnBatch() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 50e6, "A-1"));
        uint256 id = _stage(sl);
        LibQuire.Line[] memory lines = _resolve(sl);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.NotBatchParty.selector, stranger));
        BatchFacet(treasury).cancelBatch(id, lines);
        vm.prank(agentKey);
        BatchFacet(treasury).cancelBatch(id, lines);
        assertEq(uint8(BatchFacet(treasury).getBatch(id).status), uint8(LibQuire.BatchStatus.Cancelled));
    }

    // ------------------------------------------------------------ relayed staging

    function test_StageBySignature() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 50e6, "SIG-1"));
        uint256 deadline = block.timestamp + 10 minutes;
        bytes32 digest = BatchFacet(treasury).stageDigest(agentKey, sl, "quire:relay", deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(agentPk, digest);
        bytes memory sig = abi.encodePacked(r, s, v);
        vm.prank(owner); // the owner's wallet relays the agent's proposal and pays the gas
        uint256 id = BatchFacet(treasury).stageBatchBySig(agentKey, sl, "quire:relay", deadline, sig);
        assertEq(BatchFacet(treasury).getBatch(id).stagedBy, agentKey);

        // replay of the same signature fails (nonce consumed)
        vm.expectRevert();
        BatchFacet(treasury).stageBatchBySig(agentKey, sl, "quire:relay", deadline, sig);
    }

    function test_StageBySignatureRejectsWrongSigner() public {
        LibQuire.StageLine[] memory sl = _one(_line(0, 50e6, "SIG-1"));
        uint256 deadline = block.timestamp + 10 minutes;
        bytes32 digest = BatchFacet(treasury).stageDigest(agentKey, sl, "", deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(fraudPk, digest);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.BadStageSignature.selector, fraudster, agentKey));
        BatchFacet(treasury).stageBatchBySig(agentKey, sl, "", deadline, abi.encodePacked(r, s, v));
    }

    // ------------------------------------------------------------ funding

    function test_DepositWithPermit() public {
        uint256 pk = 0xF00D;
        address payer = vm.addr(pk);
        token.mint(payer, 500e6);
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                payer,
                treasury,
                500e6,
                token.nonces(payer),
                deadline
            )
        );
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), structHash)));
        uint256 before = token.balanceOf(treasury);
        vm.prank(stranger);
        LedgerFacet(treasury).depositWithPermit(payer, 500e6, deadline, v, r, s);
        assertEq(token.balanceOf(treasury), before + 500e6);
    }
}
