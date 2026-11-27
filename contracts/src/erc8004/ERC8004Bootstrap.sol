// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";

/// @title ERC8004Bootstrap
/// @notice Same role as `MinimalUUPS` in github.com/erc-8004/erc-8004-contracts (commit b9e466c):
///         the first implementation behind each registry proxy. It sets the proxy owner and slot 0
///         (identity registry address), then the owner upgrades to the unchanged reference
///         implementation and calls its `initialize` (reinitializer(2)).
///         The only difference from MinimalUUPS: the owner is a parameter instead of the 8004 team's
///         hard-coded address, because Aevum has no canonical deployment and we operate these registries.
contract ERC8004Bootstrap is OwnableUpgradeable, UUPSUpgradeable {
    address private _identityRegistry; // slot 0, matches the reference implementations

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function initialize(address owner_, address identityRegistry_) public initializer {
        __Ownable_init(owner_);
        __UUPSUpgradeable_init();
        _identityRegistry = identityRegistry_;
    }

    function _authorizeUpgrade(address) internal override onlyOwner {}

    function getVersion() external pure returns (string memory) {
        return "0.0.1-quire-bootstrap";
    }
}

/// @notice Re-export so scripts can deploy OpenZeppelin's ERC1967Proxy by name (as the reference repo does).
contract ERC8004Proxy is ERC1967Proxy {
    constructor(address implementation, bytes memory data) ERC1967Proxy(implementation, data) {}
}
