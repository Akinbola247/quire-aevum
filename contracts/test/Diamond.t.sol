// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {QuireBase} from "./utils/QuireBase.sol";
import {IDiamond, IDiamondLoupe, IDiamondCut, IERC173} from "../src/interfaces/IDiamond.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {DiamondLoupeFacet} from "../src/facets/DiamondLoupeFacet.sol";
import {DiamondCutFacet} from "../src/facets/DiamondCutFacet.sol";
import {OwnershipFacet} from "../src/facets/OwnershipFacet.sol";
import {PauseFacet} from "../src/facets/PauseFacet.sol";
import {LedgerFacet} from "../src/facets/LedgerFacet.sol";
import {TreasuryDiamond} from "../src/diamond/TreasuryDiamond.sol";
import {LibDiamond} from "../src/libraries/LibDiamond.sol";
import {LibQuire} from "../src/libraries/LibQuire.sol";
import {WotsSigner} from "./utils/WotsSigner.sol";

contract ExtraFacet {
    function hello() external pure returns (string memory) {
        return "quire";
    }
}

contract DiamondTest is QuireBase {
    function test_LoupeListsAllFacets() public view {
        IDiamondLoupe.Facet[] memory fs = DiamondLoupeFacet(treasury).facets();
        assertEq(fs.length, 9);
        assertEq(DiamondLoupeFacet(treasury).facetAddress(DiamondCutFacet.diamondCut.selector), facets.cut);
        assertEq(DiamondLoupeFacet(treasury).facetFunctionSelectors(facets.batch).length, 13);
    }

    function test_SupportsInterfaces() public view {
        assertTrue(DiamondLoupeFacet(treasury).supportsInterface(type(IERC165).interfaceId));
        assertTrue(DiamondLoupeFacet(treasury).supportsInterface(type(IDiamondCut).interfaceId));
        assertTrue(DiamondLoupeFacet(treasury).supportsInterface(type(IDiamondLoupe).interfaceId));
        assertTrue(DiamondLoupeFacet(treasury).supportsInterface(type(IERC173).interfaceId));
        assertFalse(DiamondLoupeFacet(treasury).supportsInterface(0xdeadbeef));
    }

    function test_UnknownSelectorReverts() public {
        vm.expectRevert(abi.encodeWithSelector(TreasuryDiamond.FunctionNotFound.selector, ExtraFacet.hello.selector));
        ExtraFacet(treasury).hello();
    }

    function test_OwnerCanAddFacetBeforePq() public {
        ExtraFacet extra = new ExtraFacet();
        IDiamond.FacetCut[] memory cut = new IDiamond.FacetCut[](1);
        bytes4[] memory sels = new bytes4[](1);
        sels[0] = ExtraFacet.hello.selector;
        cut[0] = IDiamond.FacetCut(address(extra), IDiamond.FacetCutAction.Add, sels);
        vm.prank(owner);
        DiamondCutFacet(treasury).diamondCut(cut, address(0), "");
        assertEq(ExtraFacet(treasury).hello(), "quire");
    }

    function test_StrangerCannotCut() public {
        IDiamond.FacetCut[] memory cut = new IDiamond.FacetCut[](0);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(LibDiamond.NotContractOwner.selector, stranger, owner));
        DiamondCutFacet(treasury).diamondCut(cut, address(0), "");
    }

    function test_CutNeedsPqOnceRootSet() public {
        WotsSigner signer = _setupPq(3);
        ExtraFacet extra = new ExtraFacet();
        IDiamond.FacetCut[] memory cut = new IDiamond.FacetCut[](1);
        bytes4[] memory sels = new bytes4[](1);
        sels[0] = ExtraFacet.hello.selector;
        cut[0] = IDiamond.FacetCut(address(extra), IDiamond.FacetCutAction.Add, sels);
        bytes32 action = DiamondCutFacet(treasury).diamondCutActionHash(cut, address(0), "");

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.PQActionNotAuthorized.selector, action));
        DiamondCutFacet(treasury).diamondCut(cut, address(0), "");

        _pqAuthorize(signer, 0, action);
        vm.prank(owner);
        DiamondCutFacet(treasury).diamondCut(cut, address(0), "");
        assertEq(ExtraFacet(treasury).hello(), "quire");

        // the authorisation is single use
        assertFalse(_isAuthorized(action));
    }

    function _isAuthorized(bytes32 action) internal view returns (bool) {
        (bool ok, bytes memory ret) = treasury.staticcall(abi.encodeWithSignature("isPqAuthorized(bytes32)", action));
        return ok && abi.decode(ret, (bool));
    }

    function test_TwoStepOwnership() public {
        address next = makeAddr("next");
        vm.prank(owner);
        OwnershipFacet(treasury).transferOwnership(next);
        assertEq(OwnershipFacet(treasury).owner(), owner);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(OwnershipFacet.NotPendingOwner.selector, stranger));
        OwnershipFacet(treasury).acceptOwnership();
        vm.prank(next);
        OwnershipFacet(treasury).acceptOwnership();
        assertEq(OwnershipFacet(treasury).owner(), next);
    }

    function test_TransferOwnershipNeedsPq() public {
        WotsSigner signer = _setupPq(3);
        address next = makeAddr("next");
        bytes32 action = OwnershipFacet(treasury).transferOwnershipActionHash(next);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.PQActionNotAuthorized.selector, action));
        OwnershipFacet(treasury).transferOwnership(next);
        _pqAuthorize(signer, 1, action);
        vm.prank(owner);
        OwnershipFacet(treasury).transferOwnership(next);
        assertEq(OwnershipFacet(treasury).pendingOwner(), next);
    }

    function test_GuardianPausesOnlyOwnerUnpauses() public {
        vm.prank(guardian);
        PauseFacet(treasury).pause();
        assertTrue(PauseFacet(treasury).paused());
        vm.prank(guardian);
        vm.expectRevert();
        PauseFacet(treasury).unpause();
        vm.prank(owner);
        PauseFacet(treasury).unpause();
        assertFalse(PauseFacet(treasury).paused());
    }

    function test_StrangerCannotPause() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.NotGuardianOrOwner.selector, stranger));
        PauseFacet(treasury).pause();
    }

    function test_FactoryTracksTreasuries() public {
        assertEq(factory.treasuryCount(), 1);
        assertEq(factory.treasuriesOf(owner)[0], treasury);
        vm.prank(stranger);
        address t2 = factory.createTreasury(address(0), 0, bytes32("other"));
        assertEq(OwnershipFacet(t2).owner(), stranger);
        assertEq(factory.treasuryCount(), 2);
        LedgerFacet.Config memory c = LedgerFacet(t2).config();
        assertEq(c.token, address(token));
        assertEq(c.identityRegistry, regs.identity);
        assertTrue(c.reputationHooks && c.validationHooks);
    }

    function test_Erc8004RegistriesWired() public view {
        assertEq(identity.getVersion(), "2.0.0");
        assertEq(reputation.getIdentityRegistry(), regs.identity);
        assertEq(validation.getIdentityRegistry(), regs.identity);
        assertEq(identity.owner(), owner);
        // the treasury owns its agent identity NFT, and the session key is the agent's registered wallet
        assertEq(identity.ownerOf(agentId), treasury);
        assertEq(identity.getAgentWallet(agentId), agentKey);
    }
}
