// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Allowances} from "../src/Allowances.sol";
import {BillEscrow} from "../src/BillEscrow.sol";
import {BillPaymaster} from "../src/BillPaymaster.sol";
import {CardHolds} from "../src/CardHolds.sol";
import {HeldMoney} from "../src/HeldMoney.sol";
import {BillAccountFactory} from "../src/account/BillAccountFactory.sol";
import {Order} from "../src/interfaces/IBillEscrow.sol";
import {UchiDeploy} from "../script/UchiDeploy.sol";
import {TestUSD} from "./utils/TestUSD.sol";

/// @dev Deploys everything the way the deploy script does (same routine, same limits as packages/config) on a test
/// dollar, with one key per role.
abstract contract Base is Test, UchiDeploy {
    uint256 internal constant USD = 1e6;

    TestUSD internal usd;
    Allowances internal allowances;
    BillEscrow internal escrow;
    CardHolds internal holds;
    BillAccountFactory internal factory;
    BillPaymaster internal paymaster;

    address internal admin = makeAddr("admin");
    address internal pauser = makeAddr("pauser");
    address internal fulfiller = makeAddr("fulfiller");
    address internal refunder = makeAddr("refunder");
    address internal settler = makeAddr("settler");
    address internal settlement = makeAddr("settlement");
    address internal reserve = makeAddr("reserve");
    uint256 internal quoterPk;
    address internal quoter;
    uint256 internal paymasterSignerPk;
    address internal paymasterSigner;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    function setUp() public virtual {
        vm.warp(1_765_000_000); // 6 Dec 2025, so day boundaries and periods are realistic
        (quoter, quoterPk) = makeAddrAndKey("quoter");
        (paymasterSigner, paymasterSignerPk) = makeAddrAndKey("paymaster-signer");
        usd = new TestUSD();

        Deployed memory d = _deployUchi(_params(IERC20(address(usd))), address(this));
        allowances = d.allowances;
        escrow = d.escrow;
        holds = d.holds;
        factory = d.factory;
        paymaster = d.paymaster;

        vm.startPrank(admin);
        escrow.grantRole(escrow.QUOTER_ROLE(), quoter);
        escrow.grantRole(escrow.FULFILLER_ROLE(), fulfiller);
        escrow.grantRole(escrow.REFUNDER_ROLE(), refunder);
        escrow.grantRole(escrow.PAUSER_ROLE(), pauser);
        holds.grantRole(holds.SETTLER_ROLE(), settler);
        holds.grantRole(holds.REFUNDER_ROLE(), refunder);
        holds.grantRole(holds.PAUSER_ROLE(), pauser);
        vm.stopPrank();

        usd.mint(reserve, 10_000 * USD);
        vm.startPrank(reserve);
        usd.approve(address(escrow), type(uint256).max);
        usd.approve(address(holds), type(uint256).max);
        vm.stopPrank();
        usd.mint(alice, 1_000 * USD);
        usd.mint(bob, 1_000 * USD);
    }

    /// @dev The same numbers as packages/config/src/contracts.ts.
    function _params(IERC20 token) internal view returns (Params memory p) {
        p.token = token;
        p.settlement = settlement;
        p.reserve = reserve;
        p.admin = admin;
        p.billCeilings = Ceilings(1_000 * USD, 2_000 * USD, 50_000 * USD, 20_000 * USD);
        p.billLimits =
            HeldMoney.Limits(uint128(100 * USD), uint128(200 * USD), uint128(5_000 * USD), uint128(2_000 * USD));
        p.billWindows = BillEscrow.Windows(2 minutes, 48 hours, 30 days);
        p.cardCeilings = Ceilings(1_000 * USD, 2_000 * USD, 50_000 * USD, 20_000 * USD);
        p.cardLimits =
            HeldMoney.Limits(uint128(100 * USD), uint128(200 * USD), uint128(5_000 * USD), uint128(2_000 * USD));
        p.cardWindows = CardHolds.Windows(1 minutes, 31 days, 180 days);
        p.paymasterSigner = paymasterSigner;
        p.paymasterMaxCostPerOp = 0.05 ether;
    }

    // ------------------------------------------------------------------ bills

    function _order(address payer, uint128 amount, bytes32 linkId, uint256 salt) internal view returns (Order memory) {
        return Order({
            payer: payer,
            amount: amount,
            payBy: uint48(vm.getBlockTimestamp() + 10 minutes),
            deliverWindow: 30 minutes,
            recipientHash: keccak256(abi.encode("meter", "45067890123", salt)),
            billHash: keccak256(abi.encode("ikeja-electric", "prepaid", amount)),
            linkId: linkId,
            salt: salt
        });
    }

    function _sign(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _quote(Order memory o) internal view returns (bytes memory) {
        return _sign(quoterPk, escrow.hashOrder(o));
    }

    function _fundBySender(address payer, Order memory o) internal returns (bytes32 orderId) {
        bytes memory q = _quote(o);
        vm.startPrank(payer);
        usd.approve(address(escrow), o.amount);
        orderId = escrow.fundBySender(o, q);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ allowances

    function _allowance(address account, address spender, address cardKey, uint128 cap, uint128 most, uint128 lifetime)
        internal
        view
        returns (Allowances.Allowance memory a)
    {
        a.account = account;
        a.spender = spender;
        a.cardKey = cardKey;
        a.capPerPeriod = cap;
        a.maxPerSpend = most;
        a.lifetimeCap = lifetime;
        a.period = 7 days;
        a.start = uint48(vm.getBlockTimestamp());
        a.end = uint48(vm.getBlockTimestamp() + 90 days);
        a.billsRoot = spender == address(0) ? bytes32(0) : bytes32(uint256(1));
        a.shopKinds = cardKey == address(0) ? 0 : type(uint256).max;
        a.salt = 1;
    }

    /// @dev The account grants it and sets its approval to what its allowances may still spend, as the app does.
    function _grant(Allowances.Allowance memory a) internal returns (bytes32 id) {
        vm.startPrank(a.account);
        id = allowances.approve(a);
        usd.approve(address(allowances), allowances.requiredApproval(a.account));
        vm.stopPrank();
    }

    function _hold(uint256 cardKeyPk, bytes32 allowanceId, bytes32 holdId, uint128 amount) internal {
        _holdKind(cardKeyPk, allowanceId, holdId, amount, 5);
    }

    function _holdKind(uint256 cardKeyPk, bytes32 allowanceId, bytes32 holdId, uint128 amount, uint8 kind) internal {
        _holdAsked(cardKeyPk, allowanceId, holdId, amount, amount, kind);
    }

    /// @dev A hold of `amount` for a shop that asked `asked` (a margin when `amount` is more).
    function _holdAsked(
        uint256 cardKeyPk,
        bytes32 allowanceId,
        bytes32 holdId,
        uint128 asked,
        uint128 amount,
        uint8 kind
    ) internal {
        uint48 expiresAt = uint48(vm.getBlockTimestamp() + 8 days);
        uint256 deadline = vm.getBlockTimestamp() + 30;
        bytes memory sig =
            _sign(cardKeyPk, allowances.hashHold(allowanceId, holdId, asked, amount, kind, expiresAt, deadline));
        allowances.holdWithSig(allowanceId, holdId, asked, amount, kind, expiresAt, deadline, sig);
    }

    // ------------------------------------------------------------------ checks

    /// @dev What every escrow must always satisfy: it holds exactly what it counts as held, and the allowance
    /// contract holds nothing and leaves no approval behind.
    function _assertBooks() internal view {
        assertEq(usd.balanceOf(address(escrow)), escrow.totalHeld(), "escrow balance == totalHeld");
        assertEq(usd.balanceOf(address(holds)), holds.totalHeld(), "holds balance == totalHeld");
        assertEq(usd.balanceOf(address(allowances)), 0, "allowances holds nothing");
        assertEq(usd.allowance(address(allowances), address(escrow)), 0, "no approval left to escrow");
        assertEq(usd.allowance(address(allowances), address(holds)), 0, "no approval left to holds");
    }
}
