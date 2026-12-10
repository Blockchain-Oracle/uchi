// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Allowances} from "../src/Allowances.sol";
import {BillEscrow} from "../src/BillEscrow.sol";
import {CardHolds} from "../src/CardHolds.sol";
import {Order} from "../src/interfaces/IBillEscrow.sol";
import {Base} from "./Base.t.sol";
import {TestUSD} from "./utils/TestUSD.sol";

/// @dev Random sequences of everything that moves money, run by the invariant fuzzer.
contract Handler is Test {
    uint256 internal constant USD = 1e6;

    TestUSD internal usd;
    BillEscrow internal escrow;
    CardHolds internal holds;
    Allowances internal allowances;
    address internal fulfiller;
    address internal refunder;
    address internal settler;
    address internal pauser;
    address internal admin;
    uint256 internal quoterPk;
    uint256 internal spenderPk;
    uint256 internal cardKeyPk;

    address[3] public actors;
    bytes32[3] public billAllowance;
    bytes32[3] public cardAllowance;
    bytes32 internal constant RECIPIENT = keccak256("meter 45067890123");

    bytes32[] public orderIds;
    bytes32[] public holdIds;
    mapping(bytes32 => uint128) public holdAmount;
    uint256 public settledGhost;
    uint256 public reserveOutGhost;
    uint256 internal salt;

    constructor(Base b, address[3] memory actors_, uint256[3] memory keys, address[5] memory roles) {
        (usd, escrow, holds, allowances) = Invariants(address(b)).contracts();
        actors = actors_;
        (quoterPk, spenderPk, cardKeyPk) = (keys[0], keys[1], keys[2]);
        (fulfiller, refunder, settler, pauser, admin) = (roles[0], roles[1], roles[2], roles[3], roles[4]);
        for (uint256 i; i < 3; ++i) {
            Allowances.Allowance memory a;
            a.account = actors[i];
            a.spender = vm.addr(spenderPk);
            a.capPerPeriod = uint128(80 * USD);
            a.maxPerSpend = uint128(40 * USD);
            a.lifetimeCap = uint128(600 * USD);
            a.period = 7 days;
            a.start = uint48(vm.getBlockTimestamp());
            a.end = uint48(vm.getBlockTimestamp() + 365 days);
            a.billsRoot = allowances.recipientLeaf(RECIPIENT);
            a.salt = i;
            Allowances.Allowance memory c = a;
            vm.startPrank(actors[i]);
            billAllowance[i] = allowances.approve(a);
            c = _card(actors[i], i);
            cardAllowance[i] = allowances.approve(c);
            usd.approve(address(allowances), type(uint256).max);
            vm.stopPrank();
        }
    }

    function _card(address account, uint256 i) internal view returns (Allowances.Allowance memory c) {
        c.account = account;
        c.cardKey = vm.addr(cardKeyPk);
        c.capPerPeriod = uint128(150 * USD);
        c.maxPerSpend = uint128(90 * USD);
        c.lifetimeCap = uint128(1_000 * USD);
        c.period = 1 days;
        c.start = uint48(vm.getBlockTimestamp());
        c.end = uint48(vm.getBlockTimestamp() + 365 days);
        c.shopKinds = 1 << 5;
        // It pays bills too: one period budget shared by bills and holds (Codex review: shared budget untested).
        c.spender = vm.addr(spenderPk);
        c.billsRoot = allowances.recipientLeaf(RECIPIENT);
        c.salt = 100 + i;
    }

    function _sign(uint256 pk, bytes32 d) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, d);
        return abi.encodePacked(r, s, v);
    }

    function _order(address payer, uint128 amount) internal returns (Order memory o) {
        o = Order({
            payer: payer,
            amount: amount,
            payBy: uint48(vm.getBlockTimestamp() + 10 minutes),
            deliverWindow: 30 minutes,
            recipientHash: RECIPIENT,
            billHash: keccak256("bill"),
            linkId: bytes32(0),
            salt: ++salt
        });
    }

    function orderCount() external view returns (uint256) {
        return orderIds.length;
    }

    function holdCount() external view returns (uint256) {
        return holdIds.length;
    }

    // ------------------------------------------------------------------ in

    function fund(uint256 who, uint256 amount) external {
        address payer = actors[who % 3];
        Order memory o = _order(payer, uint128(bound(amount, 1, 60 * USD)));
        bytes memory q = _sign(quoterPk, escrow.hashOrder(o));
        vm.startPrank(payer);
        usd.approve(address(escrow), o.amount);
        orderIds.push(escrow.fundBySender(o, q));
        vm.stopPrank();
    }

    function payBill(uint256 who, uint256 amount) external {
        uint256 i = who % 3;
        // Half the bills go through the shared allowance, against the same budget as the holds.
        bytes32 id = (who / 3) % 2 == 0 ? billAllowance[i] : cardAllowance[i];
        Order memory o = _order(actors[i], uint128(bound(amount, 1, 40 * USD)));
        bytes32 orderId = escrow.hashOrder(o);
        uint256 deadline = vm.getBlockTimestamp() + 1 minutes;
        bytes memory sig = _sign(spenderPk, allowances.hashPayBill(id, orderId, o.amount, deadline));
        orderIds.push(allowances.payBillWithSig(id, o, _sign(quoterPk, orderId), new bytes32[](0), deadline, sig));
    }

    function hold(uint256 who, uint256 amount) external {
        uint256 i = who % 3;
        uint128 a = uint128(bound(amount, 1, 90 * USD));
        bytes32 holdId = keccak256(abi.encode("purchase", ++salt));
        uint48 expiresAt = uint48(vm.getBlockTimestamp() + 8 days);
        uint256 deadline = vm.getBlockTimestamp() + 30;
        // every other hold carries the most margin a shop's ask allows (a tip): the books must hold either way
        uint128 asked = salt % 2 == 0 ? a : uint128((uint256(a) * 10_000) / 12_000);
        if (asked == 0) asked = a;
        bytes memory sig =
            _sign(cardKeyPk, allowances.hashHold(cardAllowance[i], holdId, asked, a, 5, expiresAt, deadline));
        // the margin is held only while the allowance has room for it, so what was held can be less than `a`
        uint128 held = allowances.holdWithSig(cardAllowance[i], holdId, asked, a, 5, expiresAt, deadline, sig);
        holdIds.push(holdId);
        holdAmount[holdId] = held;
    }

    // ------------------------------------------------------------------ bills out

    function _pickOrder(uint256 seed) internal view returns (bytes32 id, uint128 amount, uint128 refunded) {
        if (orderIds.length == 0) return (bytes32(0), 0, 0);
        id = orderIds[seed % orderIds.length];
        (,,,, amount, refunded,,) = escrow.orders(id);
    }

    function release(uint256 seed) external {
        (bytes32 id, uint128 amount,) = _pickOrder(seed);
        vm.prank(fulfiller);
        escrow.release(id, keccak256("proof"));
        settledGhost += amount;
    }

    function refund(uint256 seed, bool asRefunder) external {
        (bytes32 id,,) = _pickOrder(seed);
        vm.prank(asRefunder ? refunder : fulfiller);
        escrow.refund(id, BillEscrow.RefundReason.BillerFailed);
    }

    function refundExpired(uint256 seed) external {
        (bytes32 id,,) = _pickOrder(seed);
        (, uint48 deliverBy,,,,,,) = escrow.orders(id);
        if (vm.getBlockTimestamp() < deliverBy) vm.warp(deliverBy);
        escrow.refundExpired(id);
    }

    function refundDelivered(uint256 seed, uint256 amount) external {
        (bytes32 id, uint128 total, uint128 refunded) = _pickOrder(seed);
        uint128 a = uint128(bound(amount, 1, total > refunded ? total - refunded : 1));
        vm.prank(refunder);
        escrow.refundDelivered(id, a, keccak256(abi.encode("rd", ++salt)));
        reserveOutGhost += a;
    }

    // ------------------------------------------------------------------ holds out

    function _pickHold(uint256 seed)
        internal
        view
        returns (bytes32 id, uint128 held, uint128 captured, uint128 refunded)
    {
        if (holdIds.length == 0) return (bytes32(0), 0, 0, 0);
        id = holdIds[seed % holdIds.length];
        (,,, held, captured,, refunded,,,) = holds.holds(id);
    }

    function capture(uint256 seed, uint256 amount) external {
        (bytes32 id, uint128 held,,) = _pickHold(seed);
        uint128 a = uint128(bound(amount, 1, held > 0 ? held : 1));
        vm.prank(settler);
        holds.capture(id, a, keccak256(abi.encode("cap", ++salt)));
        settledGhost += a;
    }

    function releaseHold(uint256 seed, uint256 amount) external {
        (bytes32 id, uint128 held,,) = _pickHold(seed);
        uint128 a = uint128(bound(amount, 1, held > 0 ? held : 1));
        vm.prank(refunder);
        holds.release(id, a, CardHolds.ReturnReason.IssuerDropped, keccak256(abi.encode("rel", ++salt)));
    }

    function releaseExpired(uint256 seed) external {
        (bytes32 id,,,) = _pickHold(seed);
        (,, uint48 expiresAt,,,,,,,) = holds.holds(id);
        if (vm.getBlockTimestamp() < expiresAt) vm.warp(expiresAt);
        holds.releaseExpired(id);
    }

    function refundCaptured(uint256 seed, uint256 amount) external {
        (bytes32 id,, uint128 captured, uint128 refunded) = _pickHold(seed);
        uint128 a = uint128(bound(amount, 1, captured > refunded ? captured - refunded : 1));
        vm.prank(settler);
        holds.refundCaptured(id, a, keccak256(abi.encode("rc", ++salt)));
        reserveOutGhost += a;
    }

    // ------------------------------------------------------------------ time, pauses, stops

    function warp(uint256 secs) external {
        vm.warp(vm.getBlockTimestamp() + bound(secs, 1, 3 days));
    }

    function togglePause(uint256 which) external {
        uint256 k = which % 4;
        if (k == 0) {
            vm.prank(pauser);
            escrow.pauseSettle();
        } else if (k == 1) {
            vm.prank(admin);
            escrow.unpauseSettle();
        } else if (k == 2) {
            vm.prank(pauser);
            holds.pauseIntake();
        } else {
            vm.prank(admin);
            holds.unpauseIntake();
        }
    }

    function revokeBills(uint256 who) external {
        uint256 i = who % 3;
        vm.prank(actors[i]);
        allowances.revoke(billAllowance[i]);
    }
}

contract Invariants is Base {
    Handler internal handler;
    uint256 internal supply;

    function contracts() external view returns (TestUSD, BillEscrow, CardHolds, Allowances) {
        return (usd, escrow, holds, allowances);
    }

    function setUp() public override {
        super.setUp();
        (, uint256 spenderPk) = makeAddrAndKey("ai-app");
        (, uint256 cardKeyPk) = makeAddrAndKey("card-key");
        address carol = makeAddr("carol");
        usd.mint(carol, 1_000 * USD);
        handler = new Handler(
            this, [alice, bob, carol], [quoterPk, spenderPk, cardKeyPk], [fulfiller, refunder, settler, pauser, admin]
        );
        supply = usd.totalSupply();
        targetContract(address(handler));
        bytes4[] memory actions = new bytes4[](15);
        actions[0] = Handler.fund.selector;
        actions[1] = Handler.payBill.selector;
        actions[2] = Handler.hold.selector;
        actions[3] = Handler.release.selector;
        actions[4] = Handler.refund.selector;
        actions[5] = Handler.refundExpired.selector;
        actions[6] = Handler.refundDelivered.selector;
        actions[7] = Handler.capture.selector;
        actions[8] = Handler.releaseHold.selector;
        actions[9] = Handler.releaseExpired.selector;
        actions[10] = Handler.refundCaptured.selector;
        actions[11] = Handler.warp.selector;
        actions[12] = Handler.togglePause.selector;
        actions[13] = Handler.revokeBills.selector;
        actions[14] = Handler.fund.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: actions}));
    }

    function _actor(uint256 i) internal view returns (address) {
        return handler.actors(i);
    }

    /// @dev Money only ever sits with the people, the two escrows, settlement or the reserve: nothing is created,
    /// lost, or sent anywhere else.
    function invariant_moneyStaysWhereItBelongs() public view {
        uint256 sum = usd.balanceOf(_actor(0)) + usd.balanceOf(_actor(1)) + usd.balanceOf(_actor(2))
            + usd.balanceOf(address(escrow)) + usd.balanceOf(address(holds)) + usd.balanceOf(address(allowances))
            + usd.balanceOf(settlement) + usd.balanceOf(reserve);
        assertEq(sum, supply);
    }

    function invariant_escrowsHoldExactlyWhatTheyCount() public view {
        _assertBooks();
        uint256 e;
        uint256 h;
        for (uint256 i; i < 3; ++i) {
            e += escrow.heldOf(_actor(i));
            h += holds.heldOf(_actor(i));
        }
        assertEq(e, escrow.totalHeld());
        assertEq(h, holds.totalHeld());
    }

    function invariant_settlementGetsOnlyWhatWasDeliveredOrCharged() public view {
        assertEq(usd.balanceOf(settlement), handler.settledGhost());
        assertEq(usd.balanceOf(reserve), 10_000 * USD - handler.reserveOutGhost());
    }

    function invariant_holdsAddUp() public view {
        uint256 n = handler.holdCount();
        for (uint256 k; k < n; ++k) {
            bytes32 id = handler.holdIds(k);
            (,,, uint128 held, uint128 captured, uint128 returned, uint128 refunded,,,) = holds.holds(id);
            assertEq(uint256(held) + captured + returned, handler.holdAmount(id));
            assertLe(refunded, captured);
        }
        n = handler.orderCount();
        for (uint256 k; k < n; ++k) {
            (,,,, uint128 amount, uint128 refunded,,) = escrow.orders(handler.orderIds(k));
            assertLe(refunded, amount);
        }
    }

    function invariant_allowancesNeverPassTheirCaps() public view {
        for (uint256 i; i < 3; ++i) {
            bytes32[2] memory ids = [handler.billAllowance(i), handler.cardAllowance(i)];
            uint256 required;
            for (uint256 j; j < 2; ++j) {
                (, uint48 start,,, uint32 period, bool revoked,, uint128 cap,, uint128 lifetime, uint128 spent,,) =
                    allowances.allowances(ids[j]);
                uint256 idx = (vm.getBlockTimestamp() - start) / period;
                assertLe(allowances.spentIn(ids[j], idx), cap);
                assertLe(spent, lifetime);
                if (!revoked) required += lifetime - spent;
            }
            assertEq(allowances.requiredApproval(_actor(i)), required);
        }
    }
}
