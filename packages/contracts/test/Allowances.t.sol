// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Allowances} from "../src/Allowances.sol";
import {BillEscrow} from "../src/BillEscrow.sol";
import {Order} from "../src/interfaces/IBillEscrow.sol";
import {Base} from "./Base.t.sol";

contract AllowancesTest is Base {
    address internal spender;
    uint256 internal spenderPk;
    address internal cardKey;
    uint256 internal cardKeyPk;

    bytes32 internal rhMeter;
    bytes32 internal rhPhone;
    bytes32 internal root;

    function setUp() public override {
        super.setUp();
        (spender, spenderPk) = makeAddrAndKey("ai-app");
        (cardKey, cardKeyPk) = makeAddrAndKey("card-key");
        rhMeter = keccak256("meter 45067890123");
        rhPhone = keccak256("mtn 08031234567");
        bytes32 a = allowances.recipientLeaf(rhMeter);
        bytes32 b = allowances.recipientLeaf(rhPhone);
        root = a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    function _billAllowance() internal view returns (Allowances.Allowance memory a) {
        a = _allowance(alice, spender, address(0), uint128(50 * USD), uint128(20 * USD), uint128(120 * USD));
        a.billsRoot = root;
    }

    function _billOrder(bytes32 recipientHash, uint128 amount, uint256 salt) internal view returns (Order memory o) {
        o = _order(alice, amount, bytes32(0), salt);
        o.recipientHash = recipientHash;
    }

    function _proof(bytes32 recipientHash) internal view returns (bytes32[] memory p) {
        p = new bytes32[](1);
        p[0] = allowances.recipientLeaf(recipientHash == rhMeter ? rhPhone : rhMeter);
    }

    function _payBill(bytes32 id, Order memory o, uint256 pk) internal returns (bytes32) {
        uint256 deadline = vm.getBlockTimestamp() + 5 minutes;
        bytes memory sig = _sign(pk, allowances.hashPayBill(id, escrow.hashOrder(o), o.amount, deadline));
        return allowances.payBillWithSig(id, o, _quote(o), _proof(o.recipientHash), deadline, sig);
    }

    function _expectPayBillRevert(bytes32 id, Order memory o, uint256 pk, bytes memory err) internal {
        uint256 deadline = vm.getBlockTimestamp() + 5 minutes;
        bytes memory sig = _sign(pk, allowances.hashPayBill(id, escrow.hashOrder(o), o.amount, deadline));
        bytes memory q = _quote(o);
        bytes32[] memory proof = _proof(o.recipientHash);
        vm.expectRevert(err);
        allowances.payBillWithSig(id, o, q, proof, deadline, sig);
    }

    // ------------------------------------------------------------------ grant

    function test_approve_validation() public {
        Allowances.Allowance memory a = _billAllowance();
        vm.startPrank(alice);

        a.period = 2 days;
        vm.expectRevert(abi.encodeWithSelector(Allowances.BadAllowance.selector, "period"));
        allowances.approve(a);
        a.period = 7 days;

        a.end = a.start;
        vm.expectRevert(abi.encodeWithSelector(Allowances.BadAllowance.selector, "dates"));
        allowances.approve(a);
        a.end = uint48(vm.getBlockTimestamp() + 90 days);

        a.maxPerSpend = uint128(60 * USD);
        vm.expectRevert(abi.encodeWithSelector(Allowances.BadAllowance.selector, "amounts"));
        allowances.approve(a);
        a.maxPerSpend = uint128(20 * USD);

        a.lifetimeCap = uint128(40 * USD);
        vm.expectRevert(abi.encodeWithSelector(Allowances.BadAllowance.selector, "amounts"));
        allowances.approve(a);
        a.lifetimeCap = uint128(120 * USD);

        a.spender = address(0);
        vm.expectRevert(abi.encodeWithSelector(Allowances.BadAllowance.selector, "bills and spender"));
        allowances.approve(a);
        a.spender = spender;

        a.cardKey = cardKey;
        vm.expectRevert(abi.encodeWithSelector(Allowances.BadAllowance.selector, "shops and card key"));
        allowances.approve(a);
        a.cardKey = address(0);

        Allowances.Allowance memory none = _billAllowance();
        none.spender = address(0);
        none.billsRoot = bytes32(0);
        vm.expectRevert(abi.encodeWithSelector(Allowances.BadAllowance.selector, "nothing allowed"));
        allowances.approve(none);

        bytes32 id = allowances.approve(a);
        vm.expectRevert(abi.encodeWithSelector(Allowances.AllowanceExists.selector, id));
        allowances.approve(a);
        vm.stopPrank();

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Allowances.NotAccount.selector, bob, alice));
        allowances.approve(a);
        assertEq(allowances.requiredApproval(alice), 120 * USD);
    }

    function test_approveWithSig_andCancelGrant() public {
        (address owner, uint256 ownerPk) = makeAddrAndKey("eoa-owner");
        Allowances.Allowance memory a = _billAllowance();
        a.account = owner;
        bytes memory sig = _sign(ownerPk, allowances.hashAllowance(a));

        Allowances.Allowance memory b = _billAllowance();
        b.account = owner;
        b.salt = 2;
        bytes32 bId = allowances.hashAllowance(b);
        vm.expectRevert(abi.encodeWithSelector(Allowances.BadAccountSignature.selector, bId));
        allowances.approveWithSig(b, sig);

        bytes32 id = allowances.approveWithSig(a, sig);
        assertEq(allowances.accountOf(id), owner);

        // a second signed grant is cancelled before anyone submits it
        bytes memory sigB = _sign(ownerPk, bId);
        vm.prank(owner);
        allowances.cancelGrant(b);
        vm.expectRevert(abi.encodeWithSelector(Allowances.AllowanceExists.selector, bId));
        allowances.approveWithSig(b, sigB);
        assertEq(allowances.requiredApproval(owner), 120 * USD);
    }

    // ------------------------------------------------------------------ pay bills

    function test_payBill_fundsTheEscrow() public {
        bytes32 id = _grant(_billAllowance());
        Order memory o = _billOrder(rhMeter, uint128(15 * USD), 1);
        vm.prank(makeAddr("relayer"));
        bytes32 orderId = _payBill(id, o, spenderPk);

        (address payer,,, BillEscrow.Method method, uint128 amount,,, bytes32 allowanceId) = escrow.orders(orderId);
        assertEq(payer, alice);
        assertEq(uint8(method), uint8(BillEscrow.Method.Allowance));
        assertEq(amount, 15 * USD);
        assertEq(allowanceId, id);
        assertEq(allowances.spentIn(id, 0), 15 * USD);
        assertEq(allowances.requiredApproval(alice), 105 * USD);
        assertEq(usd.allowance(alice, address(allowances)), 105 * USD);
        (bool active, uint256 idx, uint256 periodEnd, uint256 spent, uint256 left) = allowances.available(id);
        assertTrue(active);
        assertEq(idx, 0);
        assertEq(periodEnd, vm.getBlockTimestamp() + 7 days);
        assertEq(spent, 15 * USD);
        assertEq(left, 35 * USD);
        _assertBooks();
    }

    function test_payBill_refusals() public {
        bytes32 id = _grant(_billAllowance());

        bytes32 stranger = keccak256("someone else's meter");
        Order memory o = _billOrder(stranger, uint128(5 * USD), 2);
        _expectPayBillRevert(
            id, o, spenderPk, abi.encodeWithSelector(Allowances.RecipientNotAllowed.selector, id, stranger)
        );

        o = _billOrder(rhMeter, uint128(21 * USD), 3);
        _expectPayBillRevert(
            id, o, spenderPk, abi.encodeWithSelector(Allowances.OverMaxPerSpend.selector, id, 21 * USD, 20 * USD)
        );

        // the card key can't sign bills
        (, uint256 otherPk) = makeAddrAndKey("other");
        o = _billOrder(rhMeter, uint128(5 * USD), 4);
        _expectPayBillRevert(id, o, otherPk, abi.encodeWithSelector(Allowances.BadSpenderSignature.selector, id));

        // the order names another payer
        o = _billOrder(rhMeter, uint128(5 * USD), 5);
        o.payer = bob;
        _expectPayBillRevert(id, o, spenderPk, abi.encodeWithSelector(Allowances.WrongPayer.selector, bob, alice));

        // a signature past its deadline
        o = _billOrder(rhMeter, uint128(5 * USD), 6);
        uint256 deadline = vm.getBlockTimestamp() + 5 minutes;
        bytes memory sig = _sign(spenderPk, allowances.hashPayBill(id, escrow.hashOrder(o), o.amount, deadline));
        bytes memory q = _quote(o);
        bytes32[] memory proof = _proof(rhMeter);
        vm.warp(deadline + 1);
        vm.expectRevert(abi.encodeWithSelector(Allowances.SignatureExpired.selector, deadline, deadline + 1));
        allowances.payBillWithSig(id, o, q, proof, deadline, sig);
    }

    function test_payBill_capPerPeriod_thenNextPeriod() public {
        bytes32 id = _grant(_billAllowance());
        _payBill(id, _billOrder(rhMeter, uint128(20 * USD), 10), spenderPk);
        _payBill(id, _billOrder(rhPhone, uint128(20 * USD), 11), spenderPk);
        uint256 periodEnd = vm.getBlockTimestamp() + 7 days;
        Order memory o = _billOrder(rhMeter, uint128(11 * USD), 12);
        _expectPayBillRevert(
            id,
            o,
            spenderPk,
            abi.encodeWithSelector(Allowances.AllowanceExceeded.selector, id, 11 * USD, 40 * USD, 50 * USD, periodEnd)
        );

        vm.warp(periodEnd);
        o = _billOrder(rhMeter, uint128(11 * USD), 13);
        _payBill(id, o, spenderPk);
        assertEq(allowances.spentIn(id, 1), 11 * USD);
    }

    function test_payBill_lifetimeCap_isGross() public {
        bytes32 id = _grant(_billAllowance());
        for (uint256 week; week < 6; ++week) {
            bytes32 orderId = _payBill(id, _billOrder(rhMeter, uint128(20 * USD), 100 + week), spenderPk);
            vm.prank(fulfiller);
            escrow.release(orderId, bytes32(0));
            vm.warp(vm.getBlockTimestamp() + 7 days);
        }
        // 120 spent: the lifetime cap is reached even though each period had room
        Order memory o = _billOrder(rhMeter, uint128(1 * USD), 200);
        _expectPayBillRevert(
            id,
            o,
            spenderPk,
            abi.encodeWithSelector(Allowances.LifetimeExceeded.selector, id, 1 * USD, 120 * USD, 120 * USD)
        );
        assertEq(allowances.requiredApproval(alice), 0);
    }

    function test_payBill_notEnoughDollars_showsTheNumbers() public {
        bytes32 id = _grant(_billAllowance());
        vm.prank(alice);
        usd.transfer(bob, 995 * USD);
        Order memory o = _billOrder(rhMeter, uint128(10 * USD), 20);
        _expectPayBillRevert(
            id, o, spenderPk, abi.encodeWithSelector(Allowances.NotEnoughDollars.selector, alice, 5 * USD, 10 * USD)
        );
    }

    function test_payBill_sameOrderTwice() public {
        bytes32 id = _grant(_billAllowance());
        Order memory o = _billOrder(rhMeter, uint128(10 * USD), 21);
        bytes32 orderId = _payBill(id, o, spenderPk);
        _expectPayBillRevert(id, o, spenderPk, abi.encodeWithSelector(Allowances.AlreadySpent.selector, orderId));
    }

    // ------------------------------------------------------------------ money that comes back

    function test_refund_creditsTheSamePeriod_notTheLifetime() public {
        bytes32 id = _grant(_billAllowance());
        bytes32 orderId = _payBill(id, _billOrder(rhMeter, uint128(20 * USD), 30), spenderPk);
        vm.prank(fulfiller);
        escrow.refund(orderId, BillEscrow.RefundReason.BillerFailed);
        assertEq(allowances.spentIn(id, 0), 0);
        (,,,,,,,,,, uint128 spentLifetime,,) = allowances.allowances(id);
        assertEq(spentLifetime, 20 * USD);
        assertEq(usd.balanceOf(alice), 1_000 * USD);
        _assertBooks();
    }

    function test_refundAfterPeriod_isNotCreditedToTheNewOne() public {
        bytes32 id = _grant(_billAllowance());
        Order memory o = _billOrder(rhMeter, uint128(20 * USD), 31);
        o.deliverWindow = 48 hours;
        bytes32 orderId = _payBill(id, o, spenderPk);
        vm.warp(vm.getBlockTimestamp() + 7 days); // a new period starts before the refund
        vm.prank(fulfiller);
        vm.expectEmit(true, true, false, true, address(allowances));
        emit Allowances.CreditAfterPeriod(id, orderId, 20 * USD, 0);
        escrow.refundExpired(orderId);
        assertEq(allowances.spentIn(id, 0), 20 * USD);
        assertEq(allowances.spentIn(id, 1), 0);
    }

    function test_refundDelivered_creditsOnlyWhatWasSpent() public {
        bytes32 id = _grant(_billAllowance());
        bytes32 orderId = _payBill(id, _billOrder(rhMeter, uint128(20 * USD), 32), spenderPk);
        vm.prank(fulfiller);
        escrow.release(orderId, bytes32(0));
        vm.prank(refunder);
        escrow.refundDelivered(orderId, uint128(8 * USD), keccak256("a"));
        assertEq(allowances.spentIn(id, 0), 12 * USD);
        vm.prank(refunder);
        escrow.refundDelivered(orderId, uint128(12 * USD), keccak256("b"));
        assertEq(allowances.spentIn(id, 0), 0);
    }

    // ------------------------------------------------------------------ stop and skip

    function test_revoke_byAccount_releasesTheApproval() public {
        bytes32 id = _grant(_billAllowance());
        _payBill(id, _billOrder(rhMeter, uint128(20 * USD), 40), spenderPk);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Allowances.NotAccount.selector, bob, alice));
        allowances.revoke(id);
        vm.prank(alice);
        allowances.revoke(id);
        assertEq(allowances.requiredApproval(alice), 0);
        Order memory o = _billOrder(rhMeter, uint128(1 * USD), 41);
        _expectPayBillRevert(id, o, spenderPk, abi.encodeWithSelector(Allowances.AllowanceIsRevoked.selector, id));
    }

    function test_revokeAsSpender_eitherKey() public {
        Allowances.Allowance memory a = _billAllowance();
        a.cardKey = cardKey;
        a.shopKinds = 1 << 5;
        bytes32 id = _grant(a);
        uint256 deadline = vm.getBlockTimestamp() + 1 minutes;

        (, uint256 otherPk) = makeAddrAndKey("other");
        bytes memory bad = _sign(otherPk, allowances.hashRevoke(id, deadline));
        vm.expectRevert(abi.encodeWithSelector(Allowances.BadSpenderSignature.selector, id));
        allowances.revokeAsSpender(id, deadline, bad);

        allowances.revokeAsSpender(id, deadline, _sign(cardKeyPk, allowances.hashRevoke(id, deadline)));
        (,,,,, bool revoked,,,,,,,) = allowances.allowances(id);
        assertTrue(revoked);
    }

    /// @dev Codex review #5: an allowance past its end leaves `requiredApproval` once closed, by anyone.
    function test_closeEnded_removesWhatItCanNoLongerSpend() public {
        Allowances.Allowance memory a = _billAllowance();
        bytes32 id = _grant(a);
        _payBill(id, _billOrder(rhMeter, uint128(20 * USD), 60), spenderPk);
        assertEq(allowances.requiredApproval(alice), 100 * USD);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Allowances.NotEnded.selector, id, vm.getBlockTimestamp(), a.end));
        allowances.closeEnded(id);

        vm.warp(a.end);
        vm.prank(bob);
        allowances.closeEnded(id);
        assertEq(allowances.requiredApproval(alice), 0);
        vm.expectRevert(abi.encodeWithSelector(Allowances.AllowanceIsRevoked.selector, id));
        allowances.closeEnded(id);
        (bool active,,,, uint256 left) = allowances.available(id);
        assertFalse(active);
        assertEq(left, 0);
    }

    /// @dev Codex review #6: a grant cancelled before it was submitted reads as inactive and can't be skipped.
    function test_cancelledGrant_viewsAndSkip() public {
        Allowances.Allowance memory a = _billAllowance();
        vm.prank(alice);
        bytes32 id = allowances.cancelGrant(a);
        (bool active, uint256 idx, uint256 periodEnd, uint256 spent, uint256 left) = allowances.available(id);
        assertFalse(active);
        assertEq(idx + periodEnd + spent + left, 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Allowances.AllowanceIsRevoked.selector, id));
        allowances.skipPeriod(id, 1);
    }

    function test_skipPeriod() public {
        bytes32 id = _grant(_billAllowance());
        vm.prank(alice);
        allowances.skipPeriod(id, 0);
        Order memory o = _billOrder(rhMeter, uint128(5 * USD), 50);
        _expectPayBillRevert(id, o, spenderPk, abi.encodeWithSelector(Allowances.PeriodIsSkipped.selector, id, 0));
        (,,,, uint256 left) = allowances.available(id);
        assertEq(left, 0);

        vm.warp(vm.getBlockTimestamp() + 7 days);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Allowances.PeriodPassed.selector, id, 0, 1));
        allowances.skipPeriod(id, 0);
        _payBill(id, _billOrder(rhMeter, uint128(5 * USD), 51), spenderPk);
    }

    function test_notActive_beforeStartAndFromEnd() public {
        Allowances.Allowance memory a = _billAllowance();
        a.start = uint48(vm.getBlockTimestamp() + 1 days);
        a.end = uint48(vm.getBlockTimestamp() + 8 days);
        bytes32 id = _grant(a);
        Order memory o = _billOrder(rhMeter, uint128(5 * USD), 60);
        _expectPayBillRevert(
            id,
            o,
            spenderPk,
            abi.encodeWithSelector(Allowances.AllowanceNotActive.selector, id, vm.getBlockTimestamp(), a.start, a.end)
        );
        vm.warp(a.end);
        o = _billOrder(rhMeter, uint128(5 * USD), 61);
        _expectPayBillRevert(
            id,
            o,
            spenderPk,
            abi.encodeWithSelector(Allowances.AllowanceNotActive.selector, id, vm.getBlockTimestamp(), a.start, a.end)
        );
    }

    // ------------------------------------------------------------------ card holds through an allowance

    function test_hold_keysAndShopKinds() public {
        Allowances.Allowance memory a =
            _allowance(alice, address(0), cardKey, uint128(80 * USD), uint128(60 * USD), uint128(500 * USD));
        a.shopKinds = (1 << 5) | (1 << 7);
        bytes32 id = _grant(a);

        _hold(cardKeyPk, id, keccak256("auth-1"), uint128(12 * USD));
        assertEq(holds.heldOf(alice), 12 * USD);

        uint48 expiresAt = uint48(vm.getBlockTimestamp() + 8 days);
        uint256 deadline = vm.getBlockTimestamp() + 30;
        bytes memory sig = _sign(
            cardKeyPk,
            allowances.hashHold(id, keccak256("auth-2"), uint128(5 * USD), uint128(5 * USD), 6, expiresAt, deadline)
        );
        vm.expectRevert(abi.encodeWithSelector(Allowances.ShopKindNotAllowed.selector, id, 6));
        allowances.holdWithSig(id, keccak256("auth-2"), uint128(5 * USD), uint128(5 * USD), 6, expiresAt, deadline, sig);

        // a bills spender key can't hold
        (, uint256 otherPk) = makeAddrAndKey("other");
        sig = _sign(
            otherPk,
            allowances.hashHold(id, keccak256("auth-3"), uint128(5 * USD), uint128(5 * USD), 5, expiresAt, deadline)
        );
        vm.expectRevert(abi.encodeWithSelector(Allowances.BadSpenderSignature.selector, id));
        allowances.holdWithSig(id, keccak256("auth-3"), uint128(5 * USD), uint128(5 * USD), 5, expiresAt, deadline, sig);
        _assertBooks();
    }

    /// The most per purchase applies to what the shop asked; the margin rides on top, up to 20% and a cent.
    function test_hold_marginAboveMostPerPurchase() public {
        Allowances.Allowance memory a =
            _allowance(alice, address(0), cardKey, uint128(80 * USD), uint128(10 * USD), uint128(500 * USD));
        a.shopKinds = 1 << 2;
        bytes32 id = _grant(a);
        uint128 asked = uint128(10 * USD);
        uint256 most = asked + (uint256(asked) * 2_000 + 9_999) / 10_000 + allowances.MARGIN_ROUNDING();

        // a $10 dinner on a $10-a-purchase card holds $12: the tip fits
        _holdAsked(cardKeyPk, id, keccak256("dinner"), asked, uint128(12 * USD), 2);
        assertEq(holds.heldOf(alice), 12 * USD);

        uint48 expiresAt = uint48(vm.getBlockTimestamp() + 8 days);
        uint256 deadline = vm.getBlockTimestamp() + 30;
        // more than the margin allows
        bytes32 h = keccak256("too-much");
        bytes memory sig =
            _sign(cardKeyPk, allowances.hashHold(id, h, asked, uint128(most + 1), 2, expiresAt, deadline));
        vm.expectRevert(abi.encodeWithSelector(Allowances.BadHoldAmount.selector, id, asked, most + 1, most));
        allowances.holdWithSig(id, h, asked, uint128(most + 1), 2, expiresAt, deadline, sig);
        // less than asked
        h = keccak256("too-little");
        sig = _sign(cardKeyPk, allowances.hashHold(id, h, asked, asked - 1, 2, expiresAt, deadline));
        vm.expectRevert(abi.encodeWithSelector(Allowances.BadHoldAmount.selector, id, asked, asked - 1, most));
        allowances.holdWithSig(id, h, asked, asked - 1, 2, expiresAt, deadline, sig);
        // the shop asking more than the most per purchase is still refused, margin or not
        h = keccak256("over");
        uint128 over = uint128(10 * USD + 1);
        sig = _sign(cardKeyPk, allowances.hashHold(id, h, over, over, 2, expiresAt, deadline));
        vm.expectRevert(abi.encodeWithSelector(Allowances.OverMaxPerSpend.selector, id, over, 10 * USD));
        allowances.holdWithSig(id, h, over, over, 2, expiresAt, deadline, sig);
        // the margin counts in the period: $12 of $80 spent
        (,,, uint256 spent,) = allowances.available(id);
        assertEq(spent, 12 * USD);
        _assertBooks();
    }

    /// The margin shrinks to the room left (period, then balance) and never turns an allowed purchase into a refusal.
    function test_hold_marginShrinksToTheRoom() public {
        Allowances.Allowance memory a =
            _allowance(alice, address(0), cardKey, uint128(10 * USD), uint128(10 * USD), uint128(500 * USD));
        a.shopKinds = 1 << 2;
        bytes32 id = _grant(a);
        // $10 asked on a $10-a-period card: the $2 margin has no room, so $10 is held
        _holdAsked(cardKeyPk, id, keccak256("dinner-1"), uint128(10 * USD), uint128(12 * USD), 2);
        assertEq(holds.heldOf(alice), 10 * USD);
        (,,, uint256 spent,) = allowances.available(id);
        assertEq(spent, 10 * USD);

        // a balance just above the asked amount: the margin takes only what is there
        Allowances.Allowance memory b =
            _allowance(bob, address(0), cardKey, uint128(80 * USD), uint128(10 * USD), uint128(500 * USD));
        b.shopKinds = 1 << 2;
        bytes32 idB = _grant(b);
        uint256 extra = usd.balanceOf(bob) - 5 * USD - USD / 2;
        vm.prank(bob);
        usd.transfer(address(0xdead), extra);
        _holdAsked(cardKeyPk, idB, keccak256("dinner-2"), uint128(5 * USD), uint128(6 * USD), 2);
        assertEq(holds.heldOf(bob), 5 * USD + USD / 2);
        assertEq(usd.balanceOf(bob), 0);
        _assertBooks();
    }

    /// A signature for one asked amount can't be replayed with another.
    function test_hold_askedIsSigned() public {
        Allowances.Allowance memory a =
            _allowance(alice, address(0), cardKey, uint128(80 * USD), uint128(10 * USD), uint128(500 * USD));
        a.shopKinds = 1 << 2;
        bytes32 id = _grant(a);
        uint48 expiresAt = uint48(vm.getBlockTimestamp() + 8 days);
        uint256 deadline = vm.getBlockTimestamp() + 30;
        bytes32 h = keccak256("p");
        bytes memory sig =
            _sign(cardKeyPk, allowances.hashHold(id, h, uint128(5 * USD), uint128(6 * USD), 2, expiresAt, deadline));
        vm.expectRevert(abi.encodeWithSelector(Allowances.BadSpenderSignature.selector, id));
        allowances.holdWithSig(id, h, uint128(6 * USD), uint128(6 * USD), 2, expiresAt, deadline, sig);
    }

    function test_credit_onlyFromTheEscrows() public {
        vm.expectRevert(abi.encodeWithSelector(Allowances.NotSource.selector, address(this)));
        allowances.credit(bytes32(0), 1);
    }
}
