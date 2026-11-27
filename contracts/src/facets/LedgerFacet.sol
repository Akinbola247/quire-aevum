// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {LibQuire} from "../libraries/LibQuire.sol";
import {LibPQ} from "../libraries/LibPQ.sol";

/// @title LedgerFacet
/// @notice Invoice registry (idempotency + blocklist), funding in/out and the treasury's accounting views.
///         Settlement events (`PaymentSettled`) are emitted by BatchFacet and are what reconciliation reads.
contract LedgerFacet {
    using SafeERC20 for IERC20;

    modifier nonReentrant() {
        LibQuire.nonReentrantBefore();
        _;
        LibQuire.nonReentrantAfter();
    }

    struct Totals {
        uint256 balance;
        uint256 totalSettled;
        uint256 paymentsSettled;
        uint256 batches;
        uint256 mandates;
    }

    struct Config {
        address token;
        address identityRegistry;
        address reputationRegistry;
        address validationRegistry;
        address entryPoint;
        address guardian;
        bool paused;
        bool reputationHooks;
        bool validationHooks;
        uint64 batchTtl;
        uint128 pqThreshold;
    }

    function invoiceStatus(bytes32 invoiceHash) external view returns (LibQuire.InvoiceStatus status, uint64 batchId) {
        LibQuire.InvoiceRecord storage r = LibQuire.s().invoices[invoiceHash];
        return (r.status, r.batchId);
    }

    /// @notice Permanently blocks an invoice key (e.g. a known fraudulent invoice) so it can never be staged.
    function blockInvoice(bytes32 invoiceHash, string calldata reason) external {
        LibQuire.enforceGuardianOrOwner();
        LibQuire.InvoiceRecord storage r = LibQuire.s().invoices[invoiceHash];
        if (r.status != LibQuire.InvoiceStatus.None) revert LibQuire.DuplicateInvoice(0, invoiceHash, r.status);
        r.status = LibQuire.InvoiceStatus.Blocked;
        emit LibQuire.InvoiceBlocked(invoiceHash, reason);
    }

    /// @notice Pulls tUSD8 in with an EIP-2612 permit (one signature, no separate approve transaction).
    function depositWithPermit(address from, uint256 amount, uint256 deadline, uint8 v, bytes32 r, bytes32 s_)
        external
        nonReentrant
    {
        IERC20 token = IERC20(LibQuire.s().token);
        // A front-run permit is not fatal: fall through to transferFrom if the allowance is already in place.
        try IERC20Permit(address(token)).permit(from, address(this), amount, deadline, v, r, s_) {} catch {}
        token.safeTransferFrom(from, address(this), amount);
        emit LibQuire.Deposited(from, amount);
    }

    function deposit(uint256 amount) external nonReentrant {
        IERC20(LibQuire.s().token).safeTransferFrom(msg.sender, address(this), amount);
        emit LibQuire.Deposited(msg.sender, amount);
    }

    /// @notice Owner withdrawal. At or above the PQ threshold it needs a WOTS pre-authorisation.
    function withdraw(address to, uint256 amount) external nonReentrant {
        LibQuire.enforceOwner();
        LibQuire.Storage storage st = LibQuire.s();
        if (to == address(0)) revert LibQuire.ZeroAddress();
        if (st.pqThreshold == 0 || amount >= st.pqThreshold) LibPQ.enforceAction(withdrawActionHash(to, amount));
        IERC20(st.token).safeTransfer(to, amount);
        emit LibQuire.Withdrawn(to, amount);
    }

    function withdrawActionHash(address to, uint256 amount) public pure returns (bytes32) {
        return keccak256(abi.encode("withdraw", to, amount));
    }

    function vendorStats(uint256 payeeAgentId) external view returns (LibQuire.VendorStats memory) {
        return LibQuire.s().vendorStats[payeeAgentId];
    }

    function totals() external view returns (Totals memory t) {
        LibQuire.Storage storage st = LibQuire.s();
        t.balance = IERC20(st.token).balanceOf(address(this));
        t.totalSettled = st.totalSettled;
        t.paymentsSettled = st.paymentsSettled;
        t.batches = st.batchCount;
        t.mandates = st.mandateCount;
    }

    function config() external view returns (Config memory c) {
        LibQuire.Storage storage st = LibQuire.s();
        c.token = st.token;
        c.identityRegistry = st.identityRegistry;
        c.reputationRegistry = st.reputationRegistry;
        c.validationRegistry = st.validationRegistry;
        c.entryPoint = st.entryPoint;
        c.guardian = st.guardian;
        c.paused = st.paused;
        c.reputationHooks = st.reputationHooks;
        c.validationHooks = st.validationHooks;
        c.batchTtl = st.batchTtl;
        c.pqThreshold = st.pqThreshold;
    }

    /// @notice Owner toggles the ERC-8004 reputation/validation write-backs.
    function setHooks(bool reputationHooks, bool validationHooks) external {
        LibQuire.enforceOwner();
        LibQuire.s().reputationHooks = reputationHooks;
        LibQuire.s().validationHooks = validationHooks;
    }
}
