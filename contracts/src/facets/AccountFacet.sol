// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {LibQuire} from "../libraries/LibQuire.sol";
import {BatchFacet} from "./BatchFacet.sol";

/// @notice ERC-4337 v0.7 packed user operation.
struct PackedUserOperation {
    address sender;
    uint256 nonce;
    bytes initCode;
    bytes callData;
    bytes32 accountGasLimits;
    uint256 preVerificationGas;
    bytes32 gasFees;
    bytes paymasterAndData;
    bytes signature;
}

interface IEntryPointLite {
    function depositTo(address account) external payable;
    function balanceOf(address account) external view returns (uint256);
    function withdrawTo(address payable withdrawAddress, uint256 withdrawAmount) external;
}

/// @title AccountFacet
/// @notice Makes the treasury diamond an ERC-4337 smart account (EntryPoint v0.7, QDay bundler) so the AI
///         agent's session key can stage batches without holding gas. Only one call shape is accepted from a
///         UserOperation: `stageBatchFor(key, ...)` signed by `key`, where `key` holds an unrevoked mandate.
///         The mandate window becomes the UserOperation's validAfter/validUntil, so the bundler itself refuses
///         expired keys. Validation reads only this account's own storage (ERC-7562 compliant).
///         Also receives ERC-721s (the treasury owns its agents' ERC-8004 identity NFTs).
contract AccountFacet {
    uint256 internal constant SIG_VALIDATION_FAILED = 1;

    function validateUserOp(PackedUserOperation calldata userOp, bytes32 userOpHash, uint256 missingAccountFunds)
        external
        returns (uint256 validationData)
    {
        LibQuire.Storage storage st = LibQuire.s();
        if (msg.sender != st.entryPoint) revert LibQuire.NotEntryPoint(msg.sender);
        validationData = _validate(st, userOp, userOpHash);
        if (missingAccountFunds > 0) {
            // The EntryPoint verifies the prefund; ignore failure here as the reference SimpleAccount does.
            (bool ok,) = payable(msg.sender).call{value: missingAccountFunds}("");
            ok;
        }
    }

    function _validate(LibQuire.Storage storage st, PackedUserOperation calldata userOp, bytes32 userOpHash)
        internal
        view
        returns (uint256)
    {
        if (st.paused || userOp.callData.length < 36) return SIG_VALIDATION_FAILED;
        if (bytes4(userOp.callData[:4]) != BatchFacet.stageBatchFor.selector) return SIG_VALIDATION_FAILED;
        address key = abi.decode(userOp.callData[4:36], (address));
        uint256 mandateId = st.mandateOfKey[key];
        if (mandateId == 0) return SIG_VALIDATION_FAILED;
        LibQuire.Mandate storage m = st.mandates[mandateId];
        if (m.revoked) return SIG_VALIDATION_FAILED;
        (address rec, ECDSA.RecoverError err,) =
            ECDSA.tryRecover(MessageHashUtils.toEthSignedMessageHash(userOpHash), userOp.signature);
        if (err != ECDSA.RecoverError.NoError || rec != key) return SIG_VALIDATION_FAILED;
        // validationData = sigFailed(0) | validUntil << 160 | validAfter << 208
        return (uint256(m.expiry) << 160) | (uint256(m.validAfter) << 208);
    }

    function entryPoint() external view returns (address) {
        return LibQuire.s().entryPoint;
    }

    /// @notice Tops up this account's EntryPoint deposit (pays the agent's gas).
    function addDeposit() external payable {
        IEntryPointLite(LibQuire.s().entryPoint).depositTo{value: msg.value}(address(this));
    }

    function getDeposit() external view returns (uint256) {
        return IEntryPointLite(LibQuire.s().entryPoint).balanceOf(address(this));
    }

    function withdrawDepositTo(address payable to, uint256 amount) external {
        LibQuire.enforceOwner();
        IEntryPointLite(LibQuire.s().entryPoint).withdrawTo(to, amount);
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }
}
