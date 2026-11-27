// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {IDiamond} from "../src/interfaces/IDiamond.sol";
import {TreasuryFactory} from "../src/TreasuryFactory.sol";
import {DiamondInit} from "../src/diamond/DiamondInit.sol";
import {DiamondCutFacet} from "../src/facets/DiamondCutFacet.sol";
import {DiamondLoupeFacet} from "../src/facets/DiamondLoupeFacet.sol";
import {OwnershipFacet} from "../src/facets/OwnershipFacet.sol";
import {PauseFacet} from "../src/facets/PauseFacet.sol";
import {MandateFacet} from "../src/facets/MandateFacet.sol";
import {BatchFacet} from "../src/facets/BatchFacet.sol";
import {LedgerFacet} from "../src/facets/LedgerFacet.sol";
import {PQApprovalFacet} from "../src/facets/PQApprovalFacet.sol";
import {AccountFacet} from "../src/facets/AccountFacet.sol";
import {ERC8004Bootstrap, ERC8004Proxy} from "../src/erc8004/ERC8004Bootstrap.sol";
import {IdentityRegistryUpgradeable} from "../src/erc8004/IdentityRegistryUpgradeable.sol";
import {ReputationRegistryUpgradeable} from "../src/erc8004/ReputationRegistryUpgradeable.sol";
import {ValidationRegistryUpgradeable} from "../src/erc8004/ValidationRegistryUpgradeable.sol";

/// @notice Deployment building blocks shared by the Foundry scripts and the test suite.
abstract contract QuireDeploy {
    struct Registries {
        address identity;
        address reputation;
        address validation;
        address bootstrap;
        address identityImpl;
        address reputationImpl;
        address validationImpl;
    }

    struct Facets {
        address cut;
        address loupe;
        address ownership;
        address pause;
        address mandate;
        address batch;
        address ledger;
        address pq;
        address account;
        address init;
    }

    /// @dev Must run with `owner` as msg.sender of the calls (broadcast or prank): it upgrades the proxies.
    function _deployRegistries(address owner) internal returns (Registries memory r) {
        ERC8004Bootstrap boot = new ERC8004Bootstrap();
        r.bootstrap = address(boot);

        r.identity = address(new ERC8004Proxy(r.bootstrap, abi.encodeCall(ERC8004Bootstrap.initialize, (owner, address(0)))));
        r.identityImpl = address(new IdentityRegistryUpgradeable());
        UUPSUpgradeable(r.identity).upgradeToAndCall(
            r.identityImpl, abi.encodeCall(IdentityRegistryUpgradeable.initialize, ())
        );

        r.reputation = address(new ERC8004Proxy(r.bootstrap, abi.encodeCall(ERC8004Bootstrap.initialize, (owner, r.identity))));
        r.reputationImpl = address(new ReputationRegistryUpgradeable());
        UUPSUpgradeable(r.reputation).upgradeToAndCall(
            r.reputationImpl, abi.encodeCall(ReputationRegistryUpgradeable.initialize, (r.identity))
        );

        r.validation = address(new ERC8004Proxy(r.bootstrap, abi.encodeCall(ERC8004Bootstrap.initialize, (owner, r.identity))));
        r.validationImpl = address(new ValidationRegistryUpgradeable());
        UUPSUpgradeable(r.validation).upgradeToAndCall(
            r.validationImpl, abi.encodeCall(ValidationRegistryUpgradeable.initialize, (r.identity))
        );
    }

    function _deployFacets() internal returns (Facets memory f) {
        f.cut = address(new DiamondCutFacet());
        f.loupe = address(new DiamondLoupeFacet());
        f.ownership = address(new OwnershipFacet());
        f.pause = address(new PauseFacet());
        f.mandate = address(new MandateFacet());
        f.batch = address(new BatchFacet());
        f.ledger = address(new LedgerFacet());
        f.pq = address(new PQApprovalFacet());
        f.account = address(new AccountFacet());
        f.init = address(new DiamondInit());
    }

    function _cuts(Facets memory f) internal pure returns (IDiamond.FacetCut[] memory cuts) {
        cuts = new IDiamond.FacetCut[](9);
        cuts[0] = _cut(f.cut, _cutSelectors());
        cuts[1] = _cut(f.loupe, _loupeSelectors());
        cuts[2] = _cut(f.ownership, _ownershipSelectors());
        cuts[3] = _cut(f.pause, _pauseSelectors());
        cuts[4] = _cut(f.mandate, _mandateSelectors());
        cuts[5] = _cut(f.batch, _batchSelectors());
        cuts[6] = _cut(f.ledger, _ledgerSelectors());
        cuts[7] = _cut(f.pq, _pqSelectors());
        cuts[8] = _cut(f.account, _accountSelectors());
    }

    function _deployFactory(Facets memory f, TreasuryFactory.Defaults memory d) internal returns (TreasuryFactory) {
        return new TreasuryFactory(_cuts(f), f.init, d);
    }

    function _cut(address facet, bytes4[] memory sels) internal pure returns (IDiamond.FacetCut memory) {
        return IDiamond.FacetCut({facetAddress: facet, action: IDiamond.FacetCutAction.Add, functionSelectors: sels});
    }

    function _cutSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](2);
        s[0] = DiamondCutFacet.diamondCut.selector;
        s[1] = DiamondCutFacet.diamondCutActionHash.selector;
    }

    function _loupeSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](5);
        s[0] = DiamondLoupeFacet.facets.selector;
        s[1] = DiamondLoupeFacet.facetFunctionSelectors.selector;
        s[2] = DiamondLoupeFacet.facetAddresses.selector;
        s[3] = DiamondLoupeFacet.facetAddress.selector;
        s[4] = DiamondLoupeFacet.supportsInterface.selector;
    }

    function _ownershipSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](5);
        s[0] = OwnershipFacet.owner.selector;
        s[1] = OwnershipFacet.pendingOwner.selector;
        s[2] = OwnershipFacet.transferOwnership.selector;
        s[3] = OwnershipFacet.acceptOwnership.selector;
        s[4] = OwnershipFacet.transferOwnershipActionHash.selector;
    }

    function _pauseSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](5);
        s[0] = PauseFacet.pause.selector;
        s[1] = PauseFacet.unpause.selector;
        s[2] = PauseFacet.setGuardian.selector;
        s[3] = PauseFacet.paused.selector;
        s[4] = PauseFacet.guardian.selector;
    }

    function _mandateSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](15);
        s[0] = MandateFacet.registerAgent.selector;
        s[1] = MandateFacet.bindAgentWallet.selector;
        s[2] = MandateFacet.grantMandate.selector;
        s[3] = MandateFacet.revokeMandate.selector;
        s[4] = MandateFacet.revokeSelf.selector;
        s[5] = MandateFacet.updatePayees.selector;
        s[6] = MandateFacet.getMandate.selector;
        s[7] = MandateFacet.mandateIdOf.selector;
        s[8] = MandateFacet.mandateCount.selector;
        s[9] = MandateFacet.remainingToday.selector;
        s[10] = MandateFacet.isPayeeAllowed.selector;
        s[11] = MandateFacet.payeesOf.selector;
        s[12] = MandateFacet.treasuryAgents.selector;
        s[13] = MandateFacet.grantMandateActionHash.selector;
        s[14] = MandateFacet.updatePayeesActionHash.selector;
    }

    function _batchSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](13);
        s[0] = BatchFacet.stageBatch.selector;
        s[1] = BatchFacet.stageBatchFor.selector;
        s[2] = BatchFacet.stageBatchBySig.selector;
        s[3] = BatchFacet.approveBatch.selector;
        s[4] = BatchFacet.rejectBatch.selector;
        s[5] = BatchFacet.cancelBatch.selector;
        s[6] = BatchFacet.executeBatch.selector;
        s[7] = BatchFacet.approvalDigest.selector;
        s[8] = BatchFacet.stageDigest.selector;
        s[9] = BatchFacet.validationRequestHash.selector;
        s[10] = BatchFacet.getBatch.selector;
        s[11] = BatchFacet.batchCount.selector;
        s[12] = BatchFacet.domainSeparator.selector;
    }

    function _ledgerSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](10);
        s[0] = LedgerFacet.invoiceStatus.selector;
        s[1] = LedgerFacet.blockInvoice.selector;
        s[2] = LedgerFacet.depositWithPermit.selector;
        s[3] = LedgerFacet.deposit.selector;
        s[4] = LedgerFacet.withdraw.selector;
        s[5] = LedgerFacet.withdrawActionHash.selector;
        s[6] = LedgerFacet.vendorStats.selector;
        s[7] = LedgerFacet.totals.selector;
        s[8] = LedgerFacet.config.selector;
        s[9] = LedgerFacet.setHooks.selector;
    }

    function _pqSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](10);
        s[0] = PQApprovalFacet.setPqRoot.selector;
        s[1] = PQApprovalFacet.pqAuthorize.selector;
        s[2] = PQApprovalFacet.setPqThreshold.selector;
        s[3] = PQApprovalFacet.pqConfig.selector;
        s[4] = PQApprovalFacet.isPqLeafUsed.selector;
        s[5] = PQApprovalFacet.pqBatchDigest.selector;
        s[6] = PQApprovalFacet.pqActionDigest.selector;
        s[7] = PQApprovalFacet.isPqAuthorized.selector;
        s[8] = PQApprovalFacet.setPqRootActionHash.selector;
        s[9] = PQApprovalFacet.setPqThresholdActionHash.selector;
    }

    function _accountSelectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](6);
        s[0] = AccountFacet.validateUserOp.selector;
        s[1] = AccountFacet.entryPoint.selector;
        s[2] = AccountFacet.addDeposit.selector;
        s[3] = AccountFacet.getDeposit.selector;
        s[4] = AccountFacet.withdrawDepositTo.selector;
        s[5] = AccountFacet.onERC721Received.selector;
    }
}
