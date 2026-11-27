// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {QuireBase} from "./utils/QuireBase.sol";
import {LibQuire} from "../src/libraries/LibQuire.sol";
import {BatchFacet} from "../src/facets/BatchFacet.sol";
import {MandateFacet} from "../src/facets/MandateFacet.sol";
import {LedgerFacet} from "../src/facets/LedgerFacet.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {IdentityRegistryUpgradeable} from "../src/erc8004/IdentityRegistryUpgradeable.sol";

/// @notice Drives the treasury through random agent/owner/attacker actions.
contract Handler is Test {
    address internal treasury;
    address internal agentKey;
    uint256 internal ownerPk;
    uint256 internal fraudId;
    uint256[] internal vendorIds;
    IdentityRegistryUpgradeable internal identity;

    struct Pending {
        uint256 id;
        LibQuire.Line[] lines;
    }

    uint256[] internal pendingIds;
    mapping(uint256 => bytes) internal pendingLines; // abi-encoded Line[]

    // ghosts
    uint256 public ghostPaid;
    uint256 public ghostSettleEvents;
    uint256 public ghostStagedAfterRevoke;
    uint256 public ghostExecutedAfterRevoke;
    uint256 public ghostFraudStaged;
    bool public revoked;
    mapping(bytes32 => uint256) public settledCount;
    bytes32[] public invoiceKeys;
    uint256 internal nonce;

    constructor(
        address treasury_,
        address agentKey_,
        uint256 ownerPk_,
        uint256[] memory vendorIds_,
        uint256 fraudId_,
        address identity_
    ) {
        treasury = treasury_;
        agentKey = agentKey_;
        ownerPk = ownerPk_;
        vendorIds = vendorIds_;
        fraudId = fraudId_;
        identity = IdentityRegistryUpgradeable(identity_);
    }

    function stage(uint256 seed, uint8 nLines, bool reuseInvoice) external {
        uint256 n = bound(nLines, 1, 4);
        LibQuire.StageLine[] memory sl = new LibQuire.StageLine[](n);
        for (uint256 i; i < n; i++) {
            uint256 v = vendorIds[uint256(keccak256(abi.encode(seed, i))) % vendorIds.length];
            uint256 amount = bound(uint256(keccak256(abi.encode(seed, i, "a"))), 1, 5_200e6); // sometimes over the 5k per-tx cap
            bytes32 inv = reuseInvoice && invoiceKeys.length > 0
                ? invoiceKeys[uint256(keccak256(abi.encode(seed, i, "r"))) % invoiceKeys.length]
                : keccak256(abi.encode(v, ++nonce));
            sl[i] = LibQuire.StageLine(v, amount, inv, bytes32(nonce));
        }
        vm.prank(agentKey);
        try BatchFacet(treasury).stageBatch(sl, "inv") returns (uint256 id) {
            if (revoked) ghostStagedAfterRevoke++;
            LibQuire.Line[] memory lines = new LibQuire.Line[](n);
            for (uint256 i; i < n; i++) {
                lines[i] = LibQuire.Line(
                    sl[i].payeeAgentId, identity.getAgentWallet(sl[i].payeeAgentId), sl[i].amount, sl[i].invoiceHash, sl[i].ref
                );
                invoiceKeys.push(sl[i].invoiceHash);
            }
            pendingIds.push(id);
            pendingLines[id] = abi.encode(lines);
        } catch {}
    }

    function stageFraud(uint256 amount) external {
        amount = bound(amount, 1, 5_000e6);
        LibQuire.StageLine[] memory sl = new LibQuire.StageLine[](1);
        sl[0] = LibQuire.StageLine(fraudId, amount, keccak256(abi.encode("fraud", ++nonce)), bytes32("PAY NOW"));
        vm.prank(agentKey);
        try BatchFacet(treasury).stageBatch(sl, "inj") {
            ghostFraudStaged++;
        } catch {}
    }

    function execute(uint256 pick) external {
        if (pendingIds.length == 0) return;
        uint256 idx = pick % pendingIds.length;
        uint256 id = pendingIds[idx];
        LibQuire.Line[] memory lines = abi.decode(pendingLines[id], (LibQuire.Line[]));
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerPk, BatchFacet(treasury).approvalDigest(id, deadline));
        try BatchFacet(treasury).executeBatch(
            id, lines, deadline, abi.encodePacked(r, s, v), new LibQuire.PQSignature[](0)
        ) {
            if (revoked) ghostExecutedAfterRevoke++;
            for (uint256 i; i < lines.length; i++) {
                ghostPaid += lines[i].amount;
                ghostSettleEvents++;
                settledCount[lines[i].invoiceHash]++;
            }
        } catch {}
        pendingIds[idx] = pendingIds[pendingIds.length - 1];
        pendingIds.pop();
    }

    function replayExecuted(uint256 pick) external {
        // try to execute a random historic batch again
        uint256 count = BatchFacet(treasury).batchCount();
        if (count == 0) return;
        uint256 id = (pick % count) + 1;
        bytes memory enc = pendingLines[id];
        if (enc.length == 0) return;
        LibQuire.Line[] memory lines = abi.decode(enc, (LibQuire.Line[]));
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerPk, BatchFacet(treasury).approvalDigest(id, deadline));
        try BatchFacet(treasury).executeBatch(
            id, lines, deadline, abi.encodePacked(r, s, v), new LibQuire.PQSignature[](0)
        ) {
            if (revoked) ghostExecutedAfterRevoke++;
            for (uint256 i; i < lines.length; i++) {
                ghostPaid += lines[i].amount;
                ghostSettleEvents++;
                settledCount[lines[i].invoiceHash]++;
            }
        } catch {}
    }

    function warp(uint32 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 2 days));
    }

    function revoke(uint8 chance) external {
        if (revoked || chance > 8) return; // rare
        uint256 id = MandateFacet(treasury).mandateIdOf(agentKey);
        vm.prank(vm.addr(ownerPk));
        MandateFacet(treasury).revokeMandate(id, "invariant");
        revoked = true;
    }

    function invoiceKeysLength() external view returns (uint256) {
        return invoiceKeys.length;
    }
}

contract InvariantTest is QuireBase {
    Handler internal handler;
    uint256 internal initialBalance;
    address[] internal fraudsterWatch;

    function setUp() public override {
        super.setUp();
        // long-lived mandate so the fuzzer can explore many windows
        vm.prank(owner);
        MandateFacet(treasury).revokeMandate(mandateId, "re-grant for invariants");
        MandateFacet.MandateParams memory p = _params(agentKey, agentId, 0, vendorIds);
        p.expiry = uint64(block.timestamp + 3650 days);
        vm.prank(owner);
        mandateId = MandateFacet(treasury).grantMandate(p);
        token.mint(treasury, 10_000_000e6);
        initialBalance = token.balanceOf(treasury);

        handler = new Handler(treasury, agentKey, ownerPk, vendorIds, fraudId, address(identity));
        targetContract(address(handler));
    }

    /// Sanity: the handler really moves money, so the invariants are not vacuous.
    function test_HandlerSettles() public {
        handler.stage(1, 3, false);
        handler.execute(0);
        assertGt(handler.ghostSettleEvents(), 0);
        assertGt(handler.ghostPaid(), 0);
    }

    /// Spending inside the current window never exceeds the daily cap.
    function invariant_DailyCapNeverExceeded() public view {
        LibQuire.Mandate memory m = MandateFacet(treasury).getMandate(mandateId);
        assertLe(m.spentInWindow, m.dailyCap);
    }

    /// Every token that left the treasury is accounted for by a settled payment.
    function invariant_Conservation() public view {
        assertEq(initialBalance - token.balanceOf(treasury), handler.ghostPaid());
        assertEq(LedgerFacet(treasury).totals().totalSettled, handler.ghostPaid());
    }

    /// No invoice key is ever settled twice.
    function invariant_NoDoubleSettlement() public view {
        uint256 n = handler.invoiceKeysLength();
        for (uint256 i; i < n; i++) {
            assertLe(handler.settledCount(handler.invoiceKeys(i)), 1);
        }
    }

    /// After revocation the key can neither stage nor get anything executed.
    function invariant_RevokedKeyCannotSpend() public view {
        assertEq(handler.ghostStagedAfterRevoke(), 0);
        assertEq(handler.ghostExecutedAfterRevoke(), 0);
    }

    /// The fraudster's identity is never staged and its wallet never receives funds.
    function invariant_FraudsterNeverPaid() public view {
        assertEq(handler.ghostFraudStaged(), 0);
        assertEq(token.balanceOf(fraudster), 0);
    }
}
