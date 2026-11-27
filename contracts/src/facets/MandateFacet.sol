// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {LibQuire} from "../libraries/LibQuire.sol";
import {LibPQ} from "../libraries/LibPQ.sol";
import {IIdentityRegistry8004} from "../interfaces/IERC8004.sol";

/// @title MandateFacet
/// @notice Scoped session keys ("mandates") for AI agents.
///         A mandate binds a session key to an ERC-8004 agent identity owned by this treasury and limits it by
///         per-payment cap, rolling 24h cap, validity window, batch size and an allowlist of vendor agent ids.
///         The key can only *stage* payments; money moves only after human (and, above a threshold, PQ) approval.
contract MandateFacet {
    struct MandateParams {
        address key;
        uint256 agentId;
        uint128 perTxCap;
        uint128 dailyCap;
        uint64 validAfter;
        uint64 expiry;
        uint32 maxLines;
        uint128 autoApproveLimit;
        uint256[] payees;
    }

    uint32 internal constant MAX_LINES_LIMIT = 64;

    // ------------------------------------------------------------ agent identity (ERC-8004)

    /// @notice Mints an ERC-8004 identity for this treasury's AI agent. The treasury owns the identity NFT.
    function registerAgent(string calldata agentURI) external returns (uint256 agentId) {
        LibQuire.enforceOwner();
        LibQuire.Storage storage st = LibQuire.s();
        agentId = IIdentityRegistry8004(st.identityRegistry).register(agentURI);
        st.agentIds.push(agentId);
        emit LibQuire.AgentRegistered(agentId, agentURI);
    }

    /// @notice Points the agent identity's `agentWallet` at a session key. `signature` is the session key's
    ///         EIP-712 `AgentWalletSet` signature, proving it controls the key (checked by the registry).
    function bindAgentWallet(uint256 agentId, address newWallet, uint256 deadline, bytes calldata signature) external {
        LibQuire.enforceOwner();
        IIdentityRegistry8004(LibQuire.s().identityRegistry).setAgentWallet(agentId, newWallet, deadline, signature);
    }

    // ------------------------------------------------------------ mandates

    /// @notice Grants a mandate. Any QDAY sent along is forwarded to the session key as a gas stipend.
    ///         With PQ enabled this needs a WOTS pre-authorisation of `grantMandateActionHash(p)`.
    function grantMandate(MandateParams calldata p) external payable returns (uint256 mandateId) {
        LibQuire.enforceOwner();
        LibPQ.enforceAction(grantMandateActionHash(p));
        LibQuire.Storage storage st = LibQuire.s();

        if (p.key == address(0)) revert LibQuire.ZeroAddress();
        if (p.perTxCap == 0 || p.dailyCap < p.perTxCap) revert LibQuire.InvalidConfig("caps");
        if (p.expiry <= block.timestamp || p.validAfter >= p.expiry) revert LibQuire.InvalidConfig("window");
        if (p.maxLines == 0 || p.maxLines > MAX_LINES_LIMIT) revert LibQuire.InvalidConfig("maxLines");
        if (p.autoApproveLimit > p.dailyCap) revert LibQuire.InvalidConfig("autoApproveLimit");

        uint256 existing = st.mandateOfKey[p.key];
        if (existing != 0) {
            LibQuire.Mandate storage old = st.mandates[existing];
            if (!old.revoked && block.timestamp < old.expiry) revert LibQuire.KeyAlreadyHasMandate(p.key, existing);
        }

        address registered = IIdentityRegistry8004(st.identityRegistry).getAgentWallet(p.agentId);
        if (registered != p.key) revert LibQuire.KeyNotAgentWallet(p.agentId, p.key, registered);

        mandateId = ++st.mandateCount;
        LibQuire.Mandate storage m = st.mandates[mandateId];
        m.key = p.key;
        m.agentId = p.agentId;
        m.perTxCap = p.perTxCap;
        m.dailyCap = p.dailyCap;
        m.validAfter = p.validAfter;
        m.expiry = p.expiry;
        m.maxLines = p.maxLines;
        m.autoApproveLimit = p.autoApproveLimit;
        m.windowStart = uint64(block.timestamp);
        st.mandateOfKey[p.key] = mandateId;

        for (uint256 i; i < p.payees.length; i++) {
            if (!st.payeeAllowed[mandateId][p.payees[i]]) {
                st.payeeAllowed[mandateId][p.payees[i]] = true;
                st.payeeList[mandateId].push(p.payees[i]);
            }
        }

        emit LibQuire.MandateGranted(
            mandateId,
            p.key,
            p.agentId,
            p.perTxCap,
            p.dailyCap,
            p.validAfter,
            p.expiry,
            p.maxLines,
            p.autoApproveLimit,
            p.payees
        );

        if (msg.value > 0) {
            (bool ok,) = p.key.call{value: msg.value}("");
            if (!ok) revert LibQuire.InvalidConfig("stipend");
        }
    }

    /// @notice Instant kill switch. Owner or guardian. Pending batches staged by this key can no longer execute.
    function revokeMandate(uint256 mandateId, string calldata reason) external {
        LibQuire.enforceGuardianOrOwner();
        _revoke(mandateId, reason);
    }

    /// @notice The agent can revoke its own key, e.g. when it detects it is being manipulated.
    function revokeSelf(string calldata reason) external {
        uint256 mandateId = LibQuire.s().mandateOfKey[msg.sender];
        if (mandateId == 0) revert LibQuire.NoActiveMandate(msg.sender);
        _revoke(mandateId, reason);
    }

    /// @notice Adding payees widens authority, so it is PQ-gated when PQ is enabled; removing never is.
    function updatePayees(uint256 mandateId, uint256[] calldata add, uint256[] calldata remove) external {
        LibQuire.enforceOwner();
        if (add.length > 0) LibPQ.enforceAction(updatePayeesActionHash(mandateId, add));
        LibQuire.Storage storage st = LibQuire.s();
        if (st.mandates[mandateId].key == address(0)) revert LibQuire.NoActiveMandate(address(0));
        for (uint256 i; i < add.length; i++) {
            if (!st.payeeAllowed[mandateId][add[i]]) {
                st.payeeAllowed[mandateId][add[i]] = true;
                st.payeeList[mandateId].push(add[i]);
            }
        }
        for (uint256 i; i < remove.length; i++) {
            st.payeeAllowed[mandateId][remove[i]] = false;
        }
        emit LibQuire.MandatePayeesUpdated(mandateId, add, remove);
    }

    function _revoke(uint256 mandateId, string calldata reason) internal {
        LibQuire.Mandate storage m = LibQuire.s().mandates[mandateId];
        if (m.key == address(0)) revert LibQuire.NoActiveMandate(address(0));
        if (m.revoked) revert LibQuire.MandateRevoked(mandateId);
        m.revoked = true;
        emit LibQuire.MandateRevokedEvt(mandateId, m.key, msg.sender, reason);
    }

    // ------------------------------------------------------------ views

    function getMandate(uint256 mandateId) external view returns (LibQuire.Mandate memory) {
        return LibQuire.s().mandates[mandateId];
    }

    function mandateIdOf(address key) external view returns (uint256) {
        return LibQuire.s().mandateOfKey[key];
    }

    function mandateCount() external view returns (uint256) {
        return LibQuire.s().mandateCount;
    }

    function remainingToday(uint256 mandateId) external view returns (uint256) {
        return LibQuire.remainingDaily(LibQuire.s().mandates[mandateId]);
    }

    function isPayeeAllowed(uint256 mandateId, uint256 payeeAgentId) external view returns (bool) {
        return LibQuire.s().payeeAllowed[mandateId][payeeAgentId];
    }

    /// @notice Vendor ids ever added to the mandate; filter with `isPayeeAllowed` for the live list.
    function payeesOf(uint256 mandateId) external view returns (uint256[] memory) {
        return LibQuire.s().payeeList[mandateId];
    }

    function treasuryAgents() external view returns (uint256[] memory) {
        return LibQuire.s().agentIds;
    }

    function grantMandateActionHash(MandateParams calldata p) public pure returns (bytes32) {
        return keccak256(abi.encode("grantMandate", p));
    }

    function updatePayeesActionHash(uint256 mandateId, uint256[] calldata add) public pure returns (bytes32) {
        return keccak256(abi.encode("updatePayees", mandateId, add));
    }
}
