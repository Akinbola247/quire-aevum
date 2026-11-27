// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {LibDiamond} from "../libraries/LibDiamond.sol";
import {IDiamond} from "../interfaces/IDiamond.sol";

/// @title TreasuryDiamond
/// @notice EIP-2535 diamond that is the organisation's treasury smart account.
///         Every behaviour lives in a facet; this contract only routes calls.
contract TreasuryDiamond {
    error FunctionNotFound(bytes4 selector);

    constructor(address _owner, IDiamond.FacetCut[] memory _cuts, address _init, bytes memory _initCalldata) payable {
        LibDiamond.setContractOwner(_owner);
        LibDiamond.diamondCut(_cuts, _init, _initCalldata);
    }

    fallback() external payable {
        LibDiamond.DiamondStorage storage ds;
        bytes32 position = LibDiamond.DIAMOND_STORAGE_POSITION;
        assembly {
            ds.slot := position
        }
        address facet = ds.selectorToFacetAndPosition[msg.sig].facetAddress;
        if (facet == address(0)) revert FunctionNotFound(msg.sig);
        assembly {
            calldatacopy(0, 0, calldatasize())
            let result := delegatecall(gas(), facet, 0, calldatasize(), 0, 0)
            returndatacopy(0, 0, returndatasize())
            switch result
            case 0 { revert(0, returndatasize()) }
            default { return(0, returndatasize()) }
        }
    }

    /// @dev Accepts native QDAY so the account can pay ERC-4337 prefunds and gas stipends.
    receive() external payable {}
}
