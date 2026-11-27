// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IDiamond} from "./interfaces/IDiamond.sol";
import {TreasuryDiamond} from "./diamond/TreasuryDiamond.sol";
import {DiamondInit} from "./diamond/DiamondInit.sol";

/// @title TreasuryFactory
/// @notice Deploys one TreasuryDiamond per organisation. Every diamond shares the same audited facet
///         contracts; only routing tables and storage are per-organisation. CREATE2 salted by the creator.
contract TreasuryFactory {
    struct Defaults {
        address token;
        address identityRegistry;
        address reputationRegistry;
        address validationRegistry;
        address entryPoint;
    }

    event TreasuryCreated(address indexed treasury, address indexed owner, address guardian, uint128 pqThreshold);

    address public immutable init;
    Defaults public defaults;
    IDiamond.FacetCut[] internal _cuts;
    mapping(address => address[]) internal _treasuriesOf;
    address[] public allTreasuries;

    constructor(IDiamond.FacetCut[] memory cuts_, address init_, Defaults memory defaults_) {
        init = init_;
        defaults = defaults_;
        for (uint256 i; i < cuts_.length; i++) {
            _cuts.push(cuts_[i]);
        }
    }

    /// @notice Creates a treasury owned by the caller.
    function createTreasury(address guardian, uint128 pqThreshold, bytes32 salt) external returns (address treasury) {
        DiamondInit.InitArgs memory a = DiamondInit.InitArgs({
            token: defaults.token,
            identityRegistry: defaults.identityRegistry,
            reputationRegistry: defaults.reputationRegistry,
            validationRegistry: defaults.validationRegistry,
            entryPoint: defaults.entryPoint,
            guardian: guardian,
            pqThreshold: pqThreshold,
            batchTtl: 7 days,
            reputationHooks: true,
            validationHooks: true
        });
        treasury = address(
            new TreasuryDiamond{salt: keccak256(abi.encode(msg.sender, salt))}(
                msg.sender, _cuts, init, abi.encodeCall(DiamondInit.init, (a))
            )
        );
        _treasuriesOf[msg.sender].push(treasury);
        allTreasuries.push(treasury);
        emit TreasuryCreated(treasury, msg.sender, guardian, pqThreshold);
    }

    function treasuriesOf(address owner) external view returns (address[] memory) {
        return _treasuriesOf[owner];
    }

    function treasuryCount() external view returns (uint256) {
        return allTreasuries.length;
    }

    function cuts() external view returns (IDiamond.FacetCut[] memory) {
        return _cuts;
    }
}
