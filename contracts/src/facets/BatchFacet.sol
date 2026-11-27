// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {LibQuire} from "../libraries/LibQuire.sol";
import {LibPQ} from "../libraries/LibPQ.sol";
import {LibDiamond} from "../libraries/LibDiamond.sol";
import {
    IIdentityRegistry8004, IReputationRegistry8004, IValidationRegistry8004
} from "../interfaces/IERC8004.sol";

/// @title BatchFacet
/// @notice Stage -> approve -> execute pipeline for tUSD8 payment batches.
///
///  * The agent proposes lines as (vendor agentId, amount, invoiceHash, reference). It never supplies an address:
///    the payee is resolved from the ERC-8004 Identity Registry (`getAgentWallet`) — "the model proposes,
///    the registry disposes".
///  * Staging enforces the mandate (live, caps, allowlist, batch size) and idempotency per invoice.
///  * Execution re-checks the mandate (so revocation kills pending batches), re-resolves every payee and reverts
///    if a vendor's registered wallet changed since staging, needs the owner's approval (on-chain or EIP-712)
///    and, at or above the PQ threshold, a WOTS co-signature. All-or-nothing.
contract BatchFacet {
    using SafeERC20 for IERC20;

    bytes32 internal constant APPROVE_TYPEHASH =
        keccak256("ApproveBatch(uint256 batchId,bytes32 linesHash,uint256 total,uint256 deadline)");
    bytes32 internal constant STAGE_TYPEHASH =
        keccak256("StageBatch(address key,bytes32 linesHash,bytes32 uriHash,uint256 nonce,uint256 deadline)");

    string internal constant REPUTATION_TAG = "quire.settled";
    string internal constant VALIDATION_TAG = "quire.batch";

    modifier nonReentrant() {
        LibQuire.nonReentrantBefore();
        _;
        LibQuire.nonReentrantAfter();
    }

    // ------------------------------------------------------------ staging

    /// @notice Stage a batch, signed by the session key as the transaction sender.
    function stageBatch(LibQuire.StageLine[] calldata lines, string calldata uri)
        external
        nonReentrant
        returns (uint256)
    {
        return _stage(msg.sender, lines, uri);
    }

    /// @notice ERC-4337 path: the EntryPoint calls this after `validateUserOp` checked the session key's signature.
    function stageBatchFor(address key, LibQuire.StageLine[] calldata lines, string calldata uri)
        external
        nonReentrant
        returns (uint256)
    {
        if (msg.sender != LibQuire.s().entryPoint) revert LibQuire.NotEntryPoint(msg.sender);
        return _stage(key, lines, uri);
    }

    /// @notice Relayed path: anyone submits, the session key's EIP-712 `StageBatch` signature authorises.
    function stageBatchBySig(
        address key,
        LibQuire.StageLine[] calldata lines,
        string calldata uri,
        uint256 deadline,
        bytes calldata signature
    ) external nonReentrant returns (uint256) {
        if (block.timestamp > deadline) revert LibQuire.StageSignatureExpired(deadline);
        LibQuire.Storage storage st = LibQuire.s();
        uint256 mandateId = st.mandateOfKey[key];
        if (mandateId == 0) revert LibQuire.NoActiveMandate(key);
        LibQuire.Mandate storage m = st.mandates[mandateId];
        bytes32 digest = LibQuire.hashTypedData(
            keccak256(
                abi.encode(
                    STAGE_TYPEHASH, key, keccak256(abi.encode(lines)), keccak256(bytes(uri)), m.stageNonce, deadline
                )
            )
        );
        (address rec, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, signature);
        if (err != ECDSA.RecoverError.NoError || rec != key) revert LibQuire.BadStageSignature(rec, key);
        m.stageNonce++;
        return _stage(key, lines, uri);
    }

    function _stage(address key, LibQuire.StageLine[] calldata lines, string calldata uri)
        internal
        returns (uint256 batchId)
    {
        LibQuire.enforceNotPaused();
        LibQuire.Storage storage st = LibQuire.s();
        uint256 mandateId = st.mandateOfKey[key];
        if (mandateId == 0) revert LibQuire.NoActiveMandate(key);
        LibQuire.Mandate storage m = LibQuire.enforceLive(mandateId);

        IIdentityRegistry8004 identity = IIdentityRegistry8004(st.identityRegistry);
        // The key must still be the agent identity's registered wallet: unbinding it in ERC-8004 also disarms it.
        address registered = identity.getAgentWallet(m.agentId);
        if (registered != key) revert LibQuire.KeyNotAgentWallet(m.agentId, key, registered);

        uint256 n = lines.length;
        if (n == 0) revert LibQuire.EmptyBatch();
        if (n > m.maxLines) revert LibQuire.TooManyLines(n, m.maxLines);

        batchId = ++st.batchCount;
        LibQuire.Line[] memory out = new LibQuire.Line[](n);
        uint256 total;
        for (uint256 i; i < n; i++) {
            LibQuire.StageLine calldata l = lines[i];
            if (l.amount == 0) revert LibQuire.ZeroAmount(i);
            if (l.amount > m.perTxCap) revert LibQuire.PerTxCapExceeded(i, l.amount, m.perTxCap);
            if (!st.payeeAllowed[mandateId][l.payeeAgentId]) revert LibQuire.PayeeNotAllowed(i, l.payeeAgentId);
            address payee = identity.getAgentWallet(l.payeeAgentId);
            if (payee == address(0)) revert LibQuire.PayeeNotRegistered(i, l.payeeAgentId);
            LibQuire.InvoiceRecord storage inv = st.invoices[l.invoiceHash];
            if (inv.status != LibQuire.InvoiceStatus.None) {
                revert LibQuire.DuplicateInvoice(i, l.invoiceHash, inv.status);
            }
            inv.status = LibQuire.InvoiceStatus.Staged;
            inv.batchId = uint64(batchId);
            out[i] = LibQuire.Line(l.payeeAgentId, payee, l.amount, l.invoiceHash, l.ref);
            total += l.amount;
        }
        uint256 remaining = LibQuire.remainingDaily(m);
        if (total > remaining) revert LibQuire.DailyCapExceeded(total, remaining);

        bytes32 linesHash = LibQuire.hashLines(out);
        bool pqRequired = st.pqThreshold != 0 && total >= st.pqThreshold;
        uint64 expiresAt = uint64(block.timestamp) + st.batchTtl;
        st.batches[batchId] = LibQuire.Batch({
            mandateId: mandateId,
            linesHash: linesHash,
            total: uint128(total),
            lineCount: uint32(n),
            stagedAt: uint64(block.timestamp),
            expiresAt: expiresAt,
            status: LibQuire.BatchStatus.Staged,
            stagedBy: key,
            pqRequired: pqRequired
        });
        emit LibQuire.BatchStaged(batchId, mandateId, key, total, linesHash, pqRequired, expiresAt, uri, out);

        if (st.validationHooks) {
            // ERC-8004 Validation Registry: the agent's proposal becomes a validation request that the
            // treasury (as validator) answers when a human approves (100), rejects (0) or the agent withdraws (50).
            try IValidationRegistry8004(st.validationRegistry).validationRequest(
                address(this), m.agentId, uri, validationRequestHash(batchId, linesHash)
            ) {} catch (bytes memory reason) {
                emit LibQuire.HookFailed("validationRequest", reason);
            }
        }
    }

    // ------------------------------------------------------------ human decisions

    /// @notice On-chain approval by the owner (alternative to an EIP-712 signature passed to `executeBatch`).
    function approveBatch(uint256 batchId) external {
        LibQuire.enforceOwner();
        LibQuire.Batch storage b = _live(batchId);
        if (b.status != LibQuire.BatchStatus.Staged) revert LibQuire.BadBatchStatus(batchId, b.status);
        b.status = LibQuire.BatchStatus.Approved;
        emit LibQuire.BatchApproved(batchId, msg.sender, false);
    }

    /// @notice Owner or guardian rejects; the invoices become stageable again (e.g. after correcting a line).
    function rejectBatch(uint256 batchId, LibQuire.Line[] calldata lines, string calldata reason)
        external
        nonReentrant
    {
        LibQuire.enforceGuardianOrOwner();
        _close(batchId, lines, LibQuire.BatchStatus.Rejected);
        emit LibQuire.BatchRejected(batchId, msg.sender, reason);
        _respond(batchId, 0, "rejected");
    }

    /// @notice The staging key (agent withdraws its proposal) or the owner cancels.
    function cancelBatch(uint256 batchId, LibQuire.Line[] calldata lines) external nonReentrant {
        LibQuire.Batch storage b = LibQuire.s().batches[batchId];
        if (msg.sender != b.stagedBy && msg.sender != LibDiamond.contractOwner()) {
            revert LibQuire.NotBatchParty(msg.sender);
        }
        _close(batchId, lines, LibQuire.BatchStatus.Cancelled);
        emit LibQuire.BatchCancelled(batchId, msg.sender);
        _respond(batchId, 50, "withdrawn");
    }

    function _close(uint256 batchId, LibQuire.Line[] calldata lines, LibQuire.BatchStatus to) internal {
        LibQuire.Storage storage st = LibQuire.s();
        LibQuire.Batch storage b = st.batches[batchId];
        if (b.status == LibQuire.BatchStatus.None) revert LibQuire.BatchNotFound(batchId);
        if (b.status != LibQuire.BatchStatus.Staged && b.status != LibQuire.BatchStatus.Approved) {
            revert LibQuire.BadBatchStatus(batchId, b.status);
        }
        if (keccak256(abi.encode(lines)) != b.linesHash) revert LibQuire.LinesMismatch(batchId);
        b.status = to;
        for (uint256 i; i < lines.length; i++) {
            LibQuire.InvoiceRecord storage inv = st.invoices[lines[i].invoiceHash];
            if (inv.status == LibQuire.InvoiceStatus.Staged && inv.batchId == batchId) delete st.invoices[lines[i].invoiceHash];
        }
    }

    // ------------------------------------------------------------ execution

    /// @param lines        the exact lines emitted in `BatchStaged` (verified against the stored hash)
    /// @param deadline     approval signature deadline (ignored when approved on-chain or auto-approved)
    /// @param approvalSig  owner's EIP-712 `ApproveBatch` signature, or empty
    /// @param pq           zero or one WOTS co-signature (required when `pqRequired`)
    function executeBatch(
        uint256 batchId,
        LibQuire.Line[] calldata lines,
        uint256 deadline,
        bytes calldata approvalSig,
        LibQuire.PQSignature[] calldata pq
    ) external nonReentrant {
        LibQuire.enforceNotPaused();
        LibQuire.Storage storage st = LibQuire.s();
        LibQuire.Batch storage b = _live(batchId);
        if (keccak256(abi.encode(lines)) != b.linesHash) revert LibQuire.LinesMismatch(batchId);
        LibQuire.Mandate storage m = LibQuire.enforceLive(b.mandateId);
        uint256 total = b.total;

        if (b.status == LibQuire.BatchStatus.Staged) {
            if (approvalSig.length > 0) {
                if (block.timestamp > deadline) revert LibQuire.ApprovalExpired(deadline);
                bytes32 digest = approvalDigest(batchId, deadline);
                (address rec, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, approvalSig);
                if (err != ECDSA.RecoverError.NoError || rec != LibDiamond.contractOwner()) {
                    revert LibQuire.BadApprovalSignature(rec);
                }
                emit LibQuire.BatchApproved(batchId, rec, true);
            } else if (m.autoApproveLimit != 0 && total <= m.autoApproveLimit && !b.pqRequired) {
                emit LibQuire.BatchApproved(batchId, address(this), false);
            } else {
                revert LibQuire.ApprovalRequired(batchId);
            }
        } else if (b.status != LibQuire.BatchStatus.Approved) {
            revert LibQuire.BadBatchStatus(batchId, b.status);
        }

        bool pqCosigned;
        if (b.pqRequired) {
            if (pq.length != 1) revert LibQuire.PQSignatureRequired(total, st.pqThreshold);
            LibPQ.verifyAndConsume(LibPQ.batchDigest(pq[0].leafIndex, batchId, b.linesHash, total), pq[0]);
            pqCosigned = true;
        }

        LibQuire.consumeDaily(m, total);
        IERC20 token = IERC20(st.token);
        uint256 bal = token.balanceOf(address(this));
        if (bal < total) revert LibQuire.InsufficientTreasuryBalance(total, bal);

        // effects
        b.status = LibQuire.BatchStatus.Executed;
        IIdentityRegistry8004 identity = IIdentityRegistry8004(st.identityRegistry);
        for (uint256 i; i < lines.length; i++) {
            LibQuire.Line calldata l = lines[i];
            address current = identity.getAgentWallet(l.payeeAgentId);
            if (current != l.payee) revert LibQuire.PayeeWalletChanged(i, l.payeeAgentId, l.payee, current);
            st.invoices[l.invoiceHash].status = LibQuire.InvoiceStatus.Settled;
            LibQuire.VendorStats storage vs = st.vendorStats[l.payeeAgentId];
            vs.payments += 1;
            vs.totalPaid += uint128(l.amount);
            vs.lastAmount = uint128(l.amount);
            vs.lastPaidAt = uint64(block.timestamp);
            emit LibQuire.PaymentSettled(batchId, l.invoiceHash, l.payeeAgentId, l.payee, l.amount, l.ref, i);
        }
        st.totalSettled += total;
        st.paymentsSettled += lines.length;

        // interactions
        for (uint256 i; i < lines.length; i++) {
            token.safeTransfer(lines[i].payee, lines[i].amount);
        }
        emit LibQuire.BatchExecuted(batchId, msg.sender, total, lines.length, pqCosigned);

        if (st.reputationHooks) _feedback(st, lines);
        _respond(batchId, 100, "approved");
    }

    // ------------------------------------------------------------ ERC-8004 hooks (best effort, never block payment)

    function _feedback(LibQuire.Storage storage st, LibQuire.Line[] calldata lines) internal {
        IReputationRegistry8004 rep = IReputationRegistry8004(st.reputationRegistry);
        for (uint256 i; i < lines.length; i++) {
            // value = settled amount with the token's 6 decimals: the vendor's on-chain payment history.
            try rep.giveFeedback(
                lines[i].payeeAgentId,
                int128(int256(lines[i].amount)),
                6,
                REPUTATION_TAG,
                "tUSD8",
                "",
                "",
                lines[i].invoiceHash
            ) {} catch (bytes memory reason) {
                emit LibQuire.HookFailed("giveFeedback", reason);
            }
        }
    }

    function _respond(uint256 batchId, uint8 response, string memory outcome) internal {
        LibQuire.Storage storage st = LibQuire.s();
        if (!st.validationHooks) return;
        LibQuire.Batch storage b = st.batches[batchId];
        try IValidationRegistry8004(st.validationRegistry).validationResponse(
            validationRequestHash(batchId, b.linesHash),
            response,
            string.concat("quire:batch/", Strings.toString(batchId), "#", outcome),
            bytes32(0),
            VALIDATION_TAG
        ) {} catch (bytes memory reason) {
            emit LibQuire.HookFailed("validationResponse", reason);
        }
    }

    // ------------------------------------------------------------ helpers & views

    function _live(uint256 batchId) internal view returns (LibQuire.Batch storage b) {
        b = LibQuire.s().batches[batchId];
        if (b.status == LibQuire.BatchStatus.None) revert LibQuire.BatchNotFound(batchId);
        if (block.timestamp >= b.expiresAt) revert LibQuire.BatchExpired(batchId, b.expiresAt);
    }

    function approvalDigest(uint256 batchId, uint256 deadline) public view returns (bytes32) {
        LibQuire.Batch storage b = LibQuire.s().batches[batchId];
        return LibQuire.hashTypedData(keccak256(abi.encode(APPROVE_TYPEHASH, batchId, b.linesHash, uint256(b.total), deadline)));
    }

    function stageDigest(address key, LibQuire.StageLine[] calldata lines, string calldata uri, uint256 deadline)
        external
        view
        returns (bytes32)
    {
        LibQuire.Storage storage st = LibQuire.s();
        uint256 nonce = st.mandates[st.mandateOfKey[key]].stageNonce;
        return LibQuire.hashTypedData(
            keccak256(abi.encode(STAGE_TYPEHASH, key, keccak256(abi.encode(lines)), keccak256(bytes(uri)), nonce, deadline))
        );
    }

    function validationRequestHash(uint256 batchId, bytes32 linesHash) public view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), batchId, linesHash));
    }

    function getBatch(uint256 batchId) external view returns (LibQuire.Batch memory) {
        return LibQuire.s().batches[batchId];
    }

    function batchCount() external view returns (uint256) {
        return LibQuire.s().batchCount;
    }

    function domainSeparator() external view returns (bytes32) {
        return LibQuire.domainSeparator();
    }
}
