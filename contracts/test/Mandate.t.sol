// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {QuireBase} from "./utils/QuireBase.sol";
import {LibQuire} from "../src/libraries/LibQuire.sol";
import {MandateFacet} from "../src/facets/MandateFacet.sol";
import {BatchFacet} from "../src/facets/BatchFacet.sol";
import {WotsSigner} from "./utils/WotsSigner.sol";

contract MandateTest is QuireBase {
    function test_GrantStoresScope() public view {
        LibQuire.Mandate memory m = MandateFacet(treasury).getMandate(mandateId);
        assertEq(m.key, agentKey);
        assertEq(m.agentId, agentId);
        assertEq(m.perTxCap, PER_TX);
        assertEq(m.dailyCap, DAILY);
        assertEq(MandateFacet(treasury).mandateIdOf(agentKey), mandateId);
        assertTrue(MandateFacet(treasury).isPayeeAllowed(mandateId, vendorIds[0]));
        assertFalse(MandateFacet(treasury).isPayeeAllowed(mandateId, fraudId));
        assertEq(MandateFacet(treasury).payeesOf(mandateId).length, 5);
        assertEq(MandateFacet(treasury).remainingToday(mandateId), DAILY);
        assertEq(MandateFacet(treasury).treasuryAgents()[0], agentId);
    }

    function test_GrantRequiresKeyToBeAgentWallet() public {
        address other = makeAddr("other");
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.KeyNotAgentWallet.selector, agentId, other, agentKey));
        MandateFacet(treasury).grantMandate(_params(other, agentId, 0, vendorIds));
    }

    function test_GrantRejectsLiveDuplicateKey() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.KeyAlreadyHasMandate.selector, agentKey, mandateId));
        MandateFacet(treasury).grantMandate(_params(agentKey, agentId, 0, vendorIds));
    }

    function test_GrantValidatesCapsAndWindow() public {
        vm.prank(owner);
        MandateFacet(treasury).revokeMandate(mandateId, "rotate");
        MandateFacet.MandateParams memory p = _params(agentKey, agentId, 0, vendorIds);
        p.dailyCap = p.perTxCap - 1;
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.InvalidConfig.selector, "caps"));
        MandateFacet(treasury).grantMandate(p);

        p = _params(agentKey, agentId, 0, vendorIds);
        p.expiry = uint64(block.timestamp);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.InvalidConfig.selector, "window"));
        MandateFacet(treasury).grantMandate(p);

        p = _params(agentKey, agentId, 0, vendorIds);
        p.maxLines = 65;
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.InvalidConfig.selector, "maxLines"));
        MandateFacet(treasury).grantMandate(p);

        p = _params(agentKey, agentId, 0, vendorIds);
        vm.prank(owner);
        uint256 id2 = MandateFacet(treasury).grantMandate(p);
        assertEq(MandateFacet(treasury).mandateIdOf(agentKey), id2);
    }

    function test_StrangerCannotGrant() public {
        vm.prank(stranger);
        vm.expectRevert();
        MandateFacet(treasury).grantMandate(_params(agentKey, agentId, 0, vendorIds));
    }

    function test_GasStipendForwardedToKey() public {
        uint256 pk2 = 0xB0B;
        uint256 id2 = _registerAndBindAgent(pk2);
        vm.deal(owner, 1 ether);
        vm.prank(owner);
        MandateFacet(treasury).grantMandate{value: 0.05 ether}(_params(vm.addr(pk2), id2, 0, vendorIds));
        assertEq(vm.addr(pk2).balance, 0.05 ether);
    }

    function test_RevokeIsInstantForOwnerGuardianAndSelf() public {
        vm.prank(guardian);
        MandateFacet(treasury).revokeMandate(mandateId, "suspicious");
        assertTrue(MandateFacet(treasury).getMandate(mandateId).revoked);
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.MandateRevoked.selector, mandateId));
        BatchFacet(treasury).stageBatch(_one(_line(0, 100e6, "INV-1")), "");
    }

    function test_AgentCanRevokeItself() public {
        vm.prank(agentKey);
        MandateFacet(treasury).revokeSelf("prompt injection detected in document 7");
        assertTrue(MandateFacet(treasury).getMandate(mandateId).revoked);
    }

    function test_StrangerCannotRevoke() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.NotGuardianOrOwner.selector, stranger));
        MandateFacet(treasury).revokeMandate(mandateId, "x");
    }

    function test_UnbindingAgentWalletDisarmsKey() public {
        // Rebinding the ERC-8004 identity to another key disarms the old key even though the mandate is live.
        _bind(agentId, 0xC0FFEE);
        vm.prank(agentKey);
        vm.expectRevert(
            abi.encodeWithSelector(LibQuire.KeyNotAgentWallet.selector, agentId, agentKey, vm.addr(0xC0FFEE))
        );
        BatchFacet(treasury).stageBatch(_one(_line(0, 100e6, "INV-1")), "");
    }

    function test_UpdatePayees() public {
        uint256[] memory add = new uint256[](1);
        add[0] = fraudId;
        uint256[] memory rem = new uint256[](1);
        rem[0] = vendorIds[0];
        vm.prank(owner);
        MandateFacet(treasury).updatePayees(mandateId, add, rem);
        assertTrue(MandateFacet(treasury).isPayeeAllowed(mandateId, fraudId));
        assertFalse(MandateFacet(treasury).isPayeeAllowed(mandateId, vendorIds[0]));
    }

    function test_AddingPayeeNeedsPqButRemovingDoesNot() public {
        WotsSigner signer = _setupPq(2);
        uint256[] memory add = new uint256[](1);
        add[0] = fraudId;
        uint256[] memory none = new uint256[](0);
        bytes32 action = MandateFacet(treasury).updatePayeesActionHash(mandateId, add);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.PQActionNotAuthorized.selector, action));
        MandateFacet(treasury).updatePayees(mandateId, add, none);

        uint256[] memory rem = new uint256[](1);
        rem[0] = vendorIds[1];
        vm.prank(owner);
        MandateFacet(treasury).updatePayees(mandateId, none, rem);
        assertFalse(MandateFacet(treasury).isPayeeAllowed(mandateId, vendorIds[1]));

        _pqAuthorize(signer, 0, action);
        vm.prank(owner);
        MandateFacet(treasury).updatePayees(mandateId, add, none);
        assertTrue(MandateFacet(treasury).isPayeeAllowed(mandateId, fraudId));
    }

    function test_GrantNeedsPqOnceRootSet() public {
        WotsSigner signer = _setupPq(2);
        uint256 pk2 = 0xB0B;
        uint256 id2 = _registerAndBindAgent(pk2);
        MandateFacet.MandateParams memory p = _params(vm.addr(pk2), id2, 0, vendorIds);
        bytes32 action = MandateFacet(treasury).grantMandateActionHash(p);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(LibQuire.PQActionNotAuthorized.selector, action));
        MandateFacet(treasury).grantMandate(p);
        _pqAuthorize(signer, 3, action);
        vm.prank(owner);
        MandateFacet(treasury).grantMandate(p);
    }
}
