// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {LibDiamond} from "./LibDiamond.sol";

/// @title LibQuire
/// @notice Diamond storage, shared types, errors, events and guards for the Quire treasury facets.
library LibQuire {
    bytes32 internal constant STORAGE_POSITION = keccak256("quire.treasury.storage.v1");

    // ---------------------------------------------------------------- types

    enum BatchStatus {
        None,
        Staged,
        Approved,
        Executed,
        Rejected,
        Cancelled
    }

    enum InvoiceStatus {
        None,
        Staged,
        Settled,
        Blocked
    }

    /// @notice A scoped session key for an AI agent. All amounts are token base units.
    struct Mandate {
        address key; // session key the agent signs with
        uint64 validAfter;
        uint64 expiry;
        bool revoked;
        uint256 agentId; // ERC-8004 id of the AI assistant; `key` must be its registered agentWallet
        uint128 perTxCap; // max amount per payment line
        uint128 dailyCap; // max settled per rolling 24h window
        uint128 spentInWindow;
        uint64 windowStart;
        uint32 maxLines; // max lines in one batch
        uint64 stageNonce; // replay protection for stageBatchBySig
        uint128 autoApproveLimit; // batches with total <= this may execute without a human (0 = never)
    }

    /// @notice Input line, as proposed by the agent. The payee address is NOT an input.
    struct StageLine {
        uint256 payeeAgentId; // ERC-8004 agent id of the vendor
        uint256 amount;
        bytes32 invoiceHash; // idempotency key: keccak256(vendorAgentId, normalised invoice number)
        bytes32 ref; // payment reference shown to the vendor (ASCII, right-padded)
    }

    /// @notice A line as committed on-chain: payee resolved from the ERC-8004 registry at staging time.
    struct Line {
        uint256 payeeAgentId;
        address payee;
        uint256 amount;
        bytes32 invoiceHash;
        bytes32 ref;
    }

    struct Batch {
        uint256 mandateId;
        bytes32 linesHash;
        uint128 total;
        uint32 lineCount;
        uint64 stagedAt;
        uint64 expiresAt;
        BatchStatus status;
        address stagedBy;
        bool pqRequired;
    }

    struct InvoiceRecord {
        InvoiceStatus status;
        uint64 batchId;
    }

    struct VendorStats {
        uint64 payments;
        uint128 totalPaid;
        uint128 lastAmount;
        uint64 lastPaidAt;
    }

    /// @notice WOTS (w=16, n=256) signature over a 256-bit digest, plus the Merkle path of its one-time key.
    struct PQSignature {
        uint32 leafIndex;
        bytes32[67] chains;
        bytes32[] proof;
    }

    struct Storage {
        // config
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
        uint128 pqThreshold; // batches with total >= this need a post-quantum co-signature
        // reentrancy (storage based: Aevum has no TSTORE)
        uint256 reentrancyStatus;
        // mandates
        uint256 mandateCount;
        mapping(uint256 => Mandate) mandates;
        mapping(address => uint256) mandateOfKey;
        mapping(uint256 => mapping(uint256 => bool)) payeeAllowed; // mandateId => vendor agentId => allowed
        mapping(uint256 => uint256[]) payeeList; // mandateId => vendor agentIds (for UI)
        uint256[] agentIds; // ERC-8004 agent ids minted by (and owned by) this treasury
        // batches and ledger
        uint256 batchCount;
        mapping(uint256 => Batch) batches;
        mapping(bytes32 => InvoiceRecord) invoices;
        mapping(uint256 => VendorStats) vendorStats;
        uint256 totalSettled;
        uint256 paymentsSettled;
        // post-quantum approvals
        bytes32 pqRoot;
        bytes32 pqPubSeed;
        uint8 pqDepth;
        uint64 pqEpoch;
        mapping(uint64 => mapping(uint256 => uint256)) pqUsed; // epoch => word => bitmap
        mapping(bytes32 => bool) pqAuthorized; // admin action hash => authorised by a WOTS signature
    }

    function s() internal pure returns (Storage storage st) {
        bytes32 position = STORAGE_POSITION;
        assembly {
            st.slot := position
        }
    }

    // ---------------------------------------------------------------- errors

    error Paused();
    error NotGuardianOrOwner(address caller);
    error NotEntryPoint(address caller);
    error Reentrancy();
    error ZeroAddress();
    error InvalidConfig(string reason);

    error NoActiveMandate(address key);
    error MandateRevoked(uint256 mandateId);
    error MandateExpired(uint256 mandateId, uint64 expiry);
    error MandateNotYetValid(uint256 mandateId, uint64 validAfter);
    error KeyNotAgentWallet(uint256 agentId, address key, address registeredWallet);
    error KeyAlreadyHasMandate(address key, uint256 mandateId);

    error EmptyBatch();
    error TooManyLines(uint256 lines, uint256 maxLines);
    error ZeroAmount(uint256 line);
    error PerTxCapExceeded(uint256 line, uint256 amount, uint256 cap);
    error DailyCapExceeded(uint256 requested, uint256 remaining);
    error PayeeNotAllowed(uint256 line, uint256 payeeAgentId);
    error PayeeNotRegistered(uint256 line, uint256 payeeAgentId);
    error DuplicateInvoice(uint256 line, bytes32 invoiceHash, InvoiceStatus status);
    error StageSignatureExpired(uint256 deadline);
    error BadStageSignature(address recovered, address key);

    error BatchNotFound(uint256 batchId);
    error BadBatchStatus(uint256 batchId, BatchStatus status);
    error BatchExpired(uint256 batchId, uint64 expiresAt);
    error LinesMismatch(uint256 batchId);
    error PayeeWalletChanged(uint256 line, uint256 payeeAgentId, address staged, address current);
    error ApprovalRequired(uint256 batchId);
    error ApprovalExpired(uint256 deadline);
    error BadApprovalSignature(address recovered);
    error InsufficientTreasuryBalance(uint256 needed, uint256 balance);
    error NotBatchParty(address caller);

    error PQRootNotSet();
    error PQSignatureRequired(uint256 total, uint256 threshold);
    error PQLeafUsed(uint64 epoch, uint32 leafIndex);
    error PQBadProof();
    error PQLeafOutOfRange(uint32 leafIndex);
    error PQActionNotAuthorized(bytes32 actionHash);

    // ---------------------------------------------------------------- events

    event AgentRegistered(uint256 indexed agentId, string agentURI);
    event MandateGranted(
        uint256 indexed mandateId,
        address indexed key,
        uint256 indexed agentId,
        uint128 perTxCap,
        uint128 dailyCap,
        uint64 validAfter,
        uint64 expiry,
        uint32 maxLines,
        uint128 autoApproveLimit,
        uint256[] payees
    );
    event MandatePayeesUpdated(uint256 indexed mandateId, uint256[] added, uint256[] removed);
    event MandateRevokedEvt(uint256 indexed mandateId, address indexed key, address indexed by, string reason);

    event BatchStaged(
        uint256 indexed batchId,
        uint256 indexed mandateId,
        address indexed stagedBy,
        uint256 total,
        bytes32 linesHash,
        bool pqRequired,
        uint64 expiresAt,
        string uri,
        Line[] lines
    );
    event BatchApproved(uint256 indexed batchId, address indexed approver, bool viaSignature);
    event BatchRejected(uint256 indexed batchId, address indexed by, string reason);
    event BatchCancelled(uint256 indexed batchId, address indexed by);
    event BatchExecuted(uint256 indexed batchId, address indexed executor, uint256 total, uint256 lines, bool pqCosigned);
    event PaymentSettled(
        uint256 indexed batchId,
        bytes32 indexed invoiceHash,
        uint256 indexed payeeAgentId,
        address payee,
        uint256 amount,
        bytes32 ref,
        uint256 lineIndex
    );
    event InvoiceBlocked(bytes32 indexed invoiceHash, string reason);

    event PQRootSet(bytes32 indexed root, bytes32 pubSeed, uint8 depth, uint64 epoch);
    event PQKeyConsumed(uint64 indexed epoch, uint32 indexed leafIndex, bytes32 digest);
    event PQActionAuthorized(bytes32 indexed actionHash, uint32 leafIndex);
    event PQThresholdSet(uint128 threshold);

    event Deposited(address indexed from, uint256 amount);
    event Withdrawn(address indexed to, uint256 amount);
    event PausedSet(bool paused, address indexed by);
    event GuardianSet(address indexed guardian);
    event HookFailed(string hook, bytes reason);

    // ---------------------------------------------------------------- guards

    function enforceOwner() internal view {
        LibDiamond.enforceIsContractOwner();
    }

    function enforceGuardianOrOwner() internal view {
        if (msg.sender != LibDiamond.contractOwner() && msg.sender != s().guardian) revert NotGuardianOrOwner(msg.sender);
    }

    function enforceNotPaused() internal view {
        if (s().paused) revert Paused();
    }

    function nonReentrantBefore() internal {
        Storage storage st = s();
        if (st.reentrancyStatus == 2) revert Reentrancy();
        st.reentrancyStatus = 2;
    }

    function nonReentrantAfter() internal {
        s().reentrancyStatus = 1;
    }

    // ---------------------------------------------------------------- EIP-712

    bytes32 internal constant EIP712_DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 internal constant NAME_HASH = keccak256("Quire Treasury");
    bytes32 internal constant VERSION_HASH = keccak256("1");

    function domainSeparator() internal view returns (bytes32) {
        return keccak256(abi.encode(EIP712_DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, block.chainid, address(this)));
    }

    function hashTypedData(bytes32 structHash) internal view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(), structHash));
    }

    // ---------------------------------------------------------------- helpers

    /// @notice Rolls the 24h window forward if it has elapsed and returns the headroom left in it.
    function remainingDaily(Mandate storage m) internal view returns (uint256) {
        if (block.timestamp >= uint256(m.windowStart) + 1 days) return m.dailyCap;
        return m.dailyCap > m.spentInWindow ? m.dailyCap - m.spentInWindow : 0;
    }

    function consumeDaily(Mandate storage m, uint256 amount) internal {
        if (block.timestamp >= uint256(m.windowStart) + 1 days) {
            m.windowStart = uint64(block.timestamp);
            m.spentInWindow = 0;
        }
        uint256 remaining = m.dailyCap - m.spentInWindow;
        if (amount > remaining) revert DailyCapExceeded(amount, remaining);
        m.spentInWindow += uint128(amount);
    }

    /// @notice Reverts unless the mandate is live right now (not revoked, inside its validity window).
    function enforceLive(uint256 mandateId) internal view returns (Mandate storage m) {
        m = s().mandates[mandateId];
        if (m.key == address(0)) revert NoActiveMandate(address(0));
        if (m.revoked) revert MandateRevoked(mandateId);
        if (block.timestamp < m.validAfter) revert MandateNotYetValid(mandateId, m.validAfter);
        if (block.timestamp >= m.expiry) revert MandateExpired(mandateId, m.expiry);
    }

    function hashLines(Line[] memory lines) internal pure returns (bytes32) {
        return keccak256(abi.encode(lines));
    }
}
