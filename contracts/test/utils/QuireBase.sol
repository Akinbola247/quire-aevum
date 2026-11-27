// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {QuireDeploy} from "../../script/QuireDeploy.sol";
import {TreasuryFactory} from "../../src/TreasuryFactory.sol";
import {MockUSD8} from "../../src/mocks/MockUSD8.sol";
import {LibQuire} from "../../src/libraries/LibQuire.sol";
import {MandateFacet} from "../../src/facets/MandateFacet.sol";
import {BatchFacet} from "../../src/facets/BatchFacet.sol";
import {LedgerFacet} from "../../src/facets/LedgerFacet.sol";
import {PQApprovalFacet} from "../../src/facets/PQApprovalFacet.sol";
import {PauseFacet} from "../../src/facets/PauseFacet.sol";
import {IdentityRegistryUpgradeable} from "../../src/erc8004/IdentityRegistryUpgradeable.sol";
import {ReputationRegistryUpgradeable} from "../../src/erc8004/ReputationRegistryUpgradeable.sol";
import {ValidationRegistryUpgradeable} from "../../src/erc8004/ValidationRegistryUpgradeable.sol";
import {WotsSigner} from "./WotsSigner.sol";

abstract contract QuireBase is Test, QuireDeploy {
    address internal constant ENTRY_POINT = address(0xE47E1);
    uint128 internal constant PER_TX = 5_000e6;
    uint128 internal constant DAILY = 20_000e6;
    uint128 internal constant PQ_THRESHOLD = 15_000e6;

    uint256 internal ownerPk = 0xA11CE;
    uint256 internal agentPk = 0xA6E47;
    uint256 internal fraudPk = 0xF4A0D;
    address internal owner;
    address internal agentKey;
    address internal fraudster;
    address internal guardian = makeAddr("guardian");
    address internal stranger = makeAddr("stranger");

    MockUSD8 internal token;
    Registries internal regs;
    Facets internal facets;
    TreasuryFactory internal factory;
    address internal treasury;

    IdentityRegistryUpgradeable internal identity;
    ReputationRegistryUpgradeable internal reputation;
    ValidationRegistryUpgradeable internal validation;

    uint256 internal agentId;
    uint256 internal mandateId;
    uint256[] internal vendorIds;
    address[] internal vendorWallets;
    uint256 internal fraudId;

    function setUp() public virtual {
        owner = vm.addr(ownerPk);
        agentKey = vm.addr(agentPk);
        fraudster = vm.addr(fraudPk);
        vm.warp(1_780_000_000);

        vm.startPrank(owner);
        regs = _deployRegistries(owner);
        token = new MockUSD8();
        facets = _deployFacets();
        factory = _deployFactory(
            facets,
            TreasuryFactory.Defaults({
                token: address(token),
                identityRegistry: regs.identity,
                reputationRegistry: regs.reputation,
                validationRegistry: regs.validation,
                entryPoint: ENTRY_POINT
            })
        );
        treasury = factory.createTreasury(guardian, PQ_THRESHOLD, bytes32("acme"));
        vm.stopPrank();

        identity = IdentityRegistryUpgradeable(regs.identity);
        reputation = ReputationRegistryUpgradeable(regs.reputation);
        validation = ValidationRegistryUpgradeable(regs.validation);

        // Five fictional vendors register themselves in ERC-8004 (agentWallet defaults to the registrant).
        for (uint256 i; i < 5; i++) {
            address w = makeAddr(string.concat("vendor", vm.toString(i)));
            vm.prank(w);
            vendorIds.push(identity.register(string.concat("ipfs://vendor/", vm.toString(i))));
            vendorWallets.push(w);
        }
        vm.prank(fraudster);
        fraudId = identity.register("ipfs://totally-legit-vendor");

        agentId = _registerAndBindAgent(agentPk);
        mandateId = _grant(agentKey, agentId, 0, vendorIds);
        token.mint(treasury, 100_000e6);
    }

    // ------------------------------------------------------------ helpers

    function _registerAndBindAgent(uint256 keyPk) internal returns (uint256 id) {
        vm.prank(owner);
        id = MandateFacet(treasury).registerAgent("ipfs://quire-agent");
        _bind(id, keyPk);
    }

    function _bind(uint256 id, uint256 keyPk) internal {
        address key = vm.addr(keyPk);
        uint256 deadline = vm.getBlockTimestamp() + 4 minutes;
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("AgentWalletSet(uint256 agentId,address newWallet,address owner,uint256 deadline)"),
                id,
                key,
                treasury,
                deadline
            )
        );
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("ERC8004IdentityRegistry"),
                keccak256("1"),
                block.chainid,
                address(identity)
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(keyPk, keccak256(abi.encodePacked("\x19\x01", domain, structHash)));
        vm.prank(owner);
        MandateFacet(treasury).bindAgentWallet(id, key, deadline, abi.encodePacked(r, s, v));
    }

    function _params(address key, uint256 id, uint128 autoLimit, uint256[] memory payees)
        internal
        view
        returns (MandateFacet.MandateParams memory)
    {
        return MandateFacet.MandateParams({
            key: key,
            agentId: id,
            perTxCap: PER_TX,
            dailyCap: DAILY,
            validAfter: uint64(block.timestamp),
            expiry: uint64(block.timestamp + 30 days),
            maxLines: 16,
            autoApproveLimit: autoLimit,
            payees: payees
        });
    }

    function _grant(address key, uint256 id, uint128 autoLimit, uint256[] memory payees) internal returns (uint256) {
        vm.prank(owner);
        return MandateFacet(treasury).grantMandate(_params(key, id, autoLimit, payees));
    }

    function _line(uint256 vendorIdx, uint256 amount, string memory invoiceNo)
        internal
        view
        returns (LibQuire.StageLine memory)
    {
        return LibQuire.StageLine({
            payeeAgentId: vendorIds[vendorIdx],
            amount: amount,
            invoiceHash: keccak256(abi.encode(vendorIds[vendorIdx], invoiceNo)),
            ref: bytes32(bytes(invoiceNo))
        });
    }

    function _one(LibQuire.StageLine memory l) internal pure returns (LibQuire.StageLine[] memory a) {
        a = new LibQuire.StageLine[](1);
        a[0] = l;
    }

    function _two(LibQuire.StageLine memory l1, LibQuire.StageLine memory l2)
        internal
        pure
        returns (LibQuire.StageLine[] memory a)
    {
        a = new LibQuire.StageLine[](2);
        a[0] = l1;
        a[1] = l2;
    }

    function _resolve(LibQuire.StageLine[] memory sl) internal view returns (LibQuire.Line[] memory out) {
        out = new LibQuire.Line[](sl.length);
        for (uint256 i; i < sl.length; i++) {
            out[i] = LibQuire.Line(
                sl[i].payeeAgentId, identity.getAgentWallet(sl[i].payeeAgentId), sl[i].amount, sl[i].invoiceHash, sl[i].ref
            );
        }
    }

    function _stage(LibQuire.StageLine[] memory sl) internal returns (uint256 batchId) {
        vm.prank(agentKey);
        batchId = BatchFacet(treasury).stageBatch(sl, "quire:test");
    }

    function _approvalSig(uint256 batchId, uint256 deadline) internal view returns (bytes memory) {
        return _approvalSigBy(ownerPk, batchId, deadline);
    }

    function _approvalSigBy(uint256 pk, uint256 batchId, uint256 deadline) internal view returns (bytes memory) {
        bytes32 digest = BatchFacet(treasury).approvalDigest(batchId, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _noPq() internal pure returns (LibQuire.PQSignature[] memory) {
        return new LibQuire.PQSignature[](0);
    }

    function _execute(uint256 batchId, LibQuire.Line[] memory lines) internal {
        uint256 deadline = vm.getBlockTimestamp() + 1 hours;
        bytes memory sig = _approvalSig(batchId, deadline);
        vm.prank(stranger); // anyone can submit once the owner signed
        BatchFacet(treasury).executeBatch(batchId, lines, deadline, sig, _noPq());
    }

    function _setupPq(uint8 depth) internal returns (WotsSigner signer) {
        signer = new WotsSigner(keccak256("test-seed"), keccak256("test-pub-seed"), depth);
        (bytes32 root, bytes32 pubSeed) = (signer.root(), signer.pubSeed());
        vm.prank(owner);
        PQApprovalFacet(treasury).setPqRoot(root, pubSeed, depth);
    }

    function _pqSign(WotsSigner signer, uint32 leaf, uint256 batchId)
        internal
        view
        returns (LibQuire.PQSignature[] memory a)
    {
        a = new LibQuire.PQSignature[](1);
        a[0] = signer.sign(leaf, PQApprovalFacet(treasury).pqBatchDigest(leaf, batchId));
    }

    function _pqAuthorize(WotsSigner signer, uint32 leaf, bytes32 actionHash) internal {
        LibQuire.PQSignature memory sig = signer.sign(leaf, PQApprovalFacet(treasury).pqActionDigest(leaf, actionHash));
        PQApprovalFacet(treasury).pqAuthorize(actionHash, sig);
    }
}
