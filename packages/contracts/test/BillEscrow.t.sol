// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {BillEscrow} from "../src/BillEscrow.sol";
import {HeldMoney} from "../src/HeldMoney.sol";
import {Order} from "../src/interfaces/IBillEscrow.sol";
import {Base} from "./Base.t.sol";

contract BillEscrowTest is Base {
    bytes32 internal constant LINK = keccak256("link-1");

    // ------------------------------------------------------------------ fund by sender

    function test_fundBySender_holdsTheMoney() public {
        Order memory o = _order(alice, uint128(25 * USD), bytes32(0), 1);
        bytes32 orderId = _fundBySender(alice, o);

        assertEq(orderId, escrow.hashOrder(o));
        (address payer, uint48 deliverBy, BillEscrow.Status status, BillEscrow.Method method, uint128 amount,,,) =
            escrow.orders(orderId);
        assertEq(payer, alice);
        assertEq(deliverBy, vm.getBlockTimestamp() + 30 minutes);
        assertEq(uint8(status), uint8(BillEscrow.Status.Held));
        assertEq(uint8(method), uint8(BillEscrow.Method.Sender));
        assertEq(amount, 25 * USD);
        assertEq(escrow.heldOf(alice), 25 * USD);
        assertEq(usd.balanceOf(alice), 975 * USD);
        _assertBooks();
    }

    function test_fund_anyPayerWhenOrderPayerIsZero() public {
        Order memory o = _order(address(0), uint128(5 * USD), bytes32(0), 2);
        bytes32 orderId = _fundBySender(bob, o);
        (address payer,,,,,,,) = escrow.orders(orderId);
        assertEq(payer, bob);
    }

    function test_fund_refusals() public {
        Order memory o = _order(alice, uint128(10 * USD), bytes32(0), 3);
        bytes memory q = _quote(o);
        vm.startPrank(alice);
        usd.approve(address(escrow), type(uint256).max);
        vm.stopPrank();

        // signed by someone who isn't a quoter
        (address stranger, uint256 strangerPk) = makeAddrAndKey("stranger");
        bytes memory badQuote = _sign(strangerPk, escrow.hashOrder(o));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(BillEscrow.BadQuote.selector, stranger));
        escrow.fundBySender(o, badQuote);

        // the order names another payer
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(BillEscrow.WrongPayer.selector, bob, alice));
        escrow.fundBySender(o, q);

        // too late to pay
        uint256 snap = vm.snapshotState();
        vm.warp(o.payBy);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(BillEscrow.AfterPayBy.selector, o.payBy, o.payBy));
        escrow.fundBySender(o, q);
        vm.revertToState(snap);

        // the same order twice
        vm.prank(alice);
        bytes32 orderId = escrow.fundBySender(o, q);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(BillEscrow.OrderAlreadyFunded.selector, orderId, BillEscrow.Status.Held)
        );
        escrow.fundBySender(o, q);
    }

    function test_fund_deliverWindowBounds() public {
        Order memory o = _order(alice, uint128(10 * USD), bytes32(0), 4);
        o.deliverWindow = 1 minutes;
        bytes memory q = _quote(o);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(BillEscrow.DeliverWindowOutOfRange.selector, 1 minutes, 2 minutes, 48 hours)
        );
        escrow.fundBySender(o, q);

        o.deliverWindow = 48 hours + 1;
        q = _quote(o);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(BillEscrow.DeliverWindowOutOfRange.selector, 48 hours + 1, 2 minutes, 48 hours)
        );
        escrow.fundBySender(o, q);
    }

    // ------------------------------------------------------------------ pay links

    function test_link_paidOnce_untilRefunded() public {
        Order memory first = _order(address(0), uint128(10 * USD), LINK, 5);
        bytes32 firstId = _fundBySender(alice, first);
        assertEq(escrow.liveOrderOfLink(LINK), firstId);

        Order memory second = _order(address(0), uint128(10 * USD), LINK, 6);
        bytes memory q = _quote(second);
        vm.startPrank(bob);
        usd.approve(address(escrow), second.amount);
        vm.expectRevert(abi.encodeWithSelector(BillEscrow.LinkAlreadyPaid.selector, LINK, firstId));
        escrow.fundBySender(second, q);
        vm.stopPrank();

        // the first payment fails and comes back: the link can be paid again
        vm.prank(fulfiller);
        escrow.refund(firstId, BillEscrow.RefundReason.BillerFailed);
        assertEq(escrow.liveOrderOfLink(LINK), bytes32(0));
        bytes32 secondId = _fundBySender(bob, second);
        assertEq(escrow.liveOrderOfLink(LINK), secondId);
    }

    function test_link_staysPaidAfterDelivery() public {
        Order memory first = _order(address(0), uint128(10 * USD), LINK, 7);
        bytes32 firstId = _fundBySender(alice, first);
        vm.prank(fulfiller);
        escrow.release(firstId, keccak256("token"));

        Order memory second = _order(address(0), uint128(10 * USD), LINK, 8);
        bytes memory q = _quote(second);
        vm.startPrank(bob);
        usd.approve(address(escrow), second.amount);
        vm.expectRevert(abi.encodeWithSelector(BillEscrow.LinkAlreadyPaid.selector, LINK, firstId));
        escrow.fundBySender(second, q);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ fund with authorization

    function test_fundWithAuthorization_fromAnyWallet() public {
        (address payer, uint256 payerPk) = makeAddrAndKey("wallet");
        usd.mint(payer, 50 * USD);
        Order memory o = _order(address(0), uint128(20 * USD), LINK, 9);
        bytes32 orderId = escrow.hashOrder(o);
        bytes memory auth =
            _sign(payerPk, usd.receiveDigest(payer, address(escrow), o.amount, 0, o.payBy, orderId));

        vm.prank(makeAddr("relayer")); // anyone may submit it
        escrow.fundWithAuthorization(o, _quote(o), payer, auth);
        (address p,,, BillEscrow.Method method,,,,) = escrow.orders(orderId);
        assertEq(p, payer);
        assertEq(uint8(method), uint8(BillEscrow.Method.Authorization));
        assertEq(usd.balanceOf(payer), 30 * USD);
        _assertBooks();
    }

    function test_fundWithAuthorization_signatureCannotPayAnotherOrder() public {
        (address payer, uint256 payerPk) = makeAddrAndKey("wallet");
        usd.mint(payer, 50 * USD);
        Order memory o = _order(address(0), uint128(20 * USD), bytes32(0), 10);
        bytes memory auth =
            _sign(payerPk, usd.receiveDigest(payer, address(escrow), o.amount, 0, o.payBy, escrow.hashOrder(o)));

        Order memory other = _order(address(0), uint128(20 * USD), bytes32(0), 11);
        bytes memory q = _quote(other);
        vm.expectRevert("FiatTokenV2: invalid signature");
        escrow.fundWithAuthorization(other, q, payer, auth);
    }

    function test_fundWithAuthorization_moneyOnlyFromFrom() public {
        (address payer, uint256 payerPk) = makeAddrAndKey("wallet");
        usd.mint(payer, 50 * USD);
        Order memory o = _order(address(0), uint128(20 * USD), bytes32(0), 12);
        bytes memory auth =
            _sign(payerPk, usd.receiveDigest(payer, address(escrow), o.amount, 0, o.payBy, escrow.hashOrder(o)));
        bytes memory q = _quote(o);
        // the same authorization claimed for someone else's money fails
        vm.expectRevert("FiatTokenV2: invalid signature");
        escrow.fundWithAuthorization(o, q, alice, auth);
    }

    // ------------------------------------------------------------------ release

    function test_release_sendsToSettlement() public {
        bytes32 orderId = _fundBySender(alice, _order(alice, uint128(30 * USD), bytes32(0), 13));
        vm.prank(fulfiller);
        escrow.release(orderId, keccak256("ref|token|salt"));
        assertEq(usd.balanceOf(settlement), 30 * USD);
        assertEq(escrow.heldOf(alice), 0);
        assertEq(escrow.settledOn(vm.getBlockTimestamp() / 1 days), 30 * USD);
        (,, BillEscrow.Status status,,,,,) = escrow.orders(orderId);
        assertEq(uint8(status), uint8(BillEscrow.Status.Released));
        _assertBooks();
    }

    function test_release_refusals() public {
        bytes32 orderId = _fundBySender(alice, _order(alice, uint128(30 * USD), bytes32(0), 14));
        bytes32 fulfillerRole = escrow.FULFILLER_ROLE();
        vm.prank(refunder); // the refunder can only give money back
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, refunder, fulfillerRole)
        );
        escrow.release(orderId, bytes32(0));

        (, uint48 deliverBy,,,,,,) = escrow.orders(orderId);
        vm.warp(deliverBy);
        vm.prank(fulfiller);
        vm.expectRevert(abi.encodeWithSelector(BillEscrow.AfterDeliverBy.selector, deliverBy, deliverBy));
        escrow.release(orderId, bytes32(0));

        vm.prank(fulfiller);
        vm.expectRevert(abi.encodeWithSelector(BillEscrow.NotHeld.selector, keccak256("nope"), BillEscrow.Status.None));
        escrow.release(keccak256("nope"), bytes32(0));
    }

    // ------------------------------------------------------------------ refunds

    function test_refund_byFulfillerOrRefunder() public {
        bytes32 a = _fundBySender(alice, _order(alice, uint128(10 * USD), bytes32(0), 15));
        bytes32 b = _fundBySender(alice, _order(alice, uint128(10 * USD), bytes32(0), 16));
        vm.prank(fulfiller);
        escrow.refund(a, BillEscrow.RefundReason.PriceChanged);
        vm.prank(refunder);
        escrow.refund(b, BillEscrow.RefundReason.NameChanged);
        assertEq(usd.balanceOf(alice), 1_000 * USD);
        assertEq(escrow.heldOf(alice), 0);

        vm.prank(fulfiller);
        vm.expectRevert(abi.encodeWithSelector(BillEscrow.NotHeld.selector, a, BillEscrow.Status.Refunded));
        escrow.refund(a, BillEscrow.RefundReason.Other);

        bytes32 c = _fundBySender(alice, _order(alice, uint128(10 * USD), bytes32(0), 17));
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(BillEscrow.NotFulfillerOrRefunder.selector, bob));
        escrow.refund(c, BillEscrow.RefundReason.Other);
        _assertBooks();
    }

    function test_refundExpired_byAnyoneFromDeliverBy() public {
        bytes32 orderId = _fundBySender(alice, _order(alice, uint128(10 * USD), LINK, 18));
        (, uint48 deliverBy,,,,,,) = escrow.orders(orderId);

        vm.warp(deliverBy - 1);
        vm.expectRevert(abi.encodeWithSelector(BillEscrow.BeforeDeliverBy.selector, deliverBy - 1, deliverBy));
        escrow.refundExpired(orderId);

        vm.warp(deliverBy);
        vm.prank(bob);
        escrow.refundExpired(orderId);
        assertEq(usd.balanceOf(alice), 1_000 * USD);
        assertEq(escrow.liveOrderOfLink(LINK), bytes32(0));
        (,, BillEscrow.Status status,,,,,) = escrow.orders(orderId);
        assertEq(uint8(status), uint8(BillEscrow.Status.Reclaimed));
        _assertBooks();
    }

    function test_refundDelivered_fromReserve_inParts_onceperRef() public {
        bytes32 orderId = _fundBySender(alice, _order(alice, uint128(40 * USD), bytes32(0), 19));
        vm.prank(fulfiller);
        escrow.release(orderId, bytes32(0));

        vm.prank(refunder);
        escrow.refundDelivered(orderId, uint128(15 * USD), keccak256("r1"));
        vm.prank(refunder);
        vm.expectRevert(abi.encodeWithSelector(BillEscrow.RefAlreadyUsed.selector, keccak256("r1")));
        escrow.refundDelivered(orderId, uint128(15 * USD), keccak256("r1"));

        vm.prank(fulfiller);
        vm.expectRevert(
            abi.encodeWithSelector(BillEscrow.OverRefund.selector, orderId, 15 * USD, 26 * USD, 40 * USD)
        );
        escrow.refundDelivered(orderId, uint128(26 * USD), keccak256("r2"));

        vm.prank(fulfiller);
        escrow.refundDelivered(orderId, uint128(25 * USD), keccak256("r3"));
        assertEq(usd.balanceOf(alice), 1_000 * USD);
        assertEq(usd.balanceOf(reserve), 10_000 * USD - 40 * USD);
        _assertBooks();
    }

    function test_refundDelivered_window_andState() public {
        bytes32 held = _fundBySender(alice, _order(alice, uint128(10 * USD), bytes32(0), 20));
        vm.prank(refunder);
        vm.expectRevert(abi.encodeWithSelector(BillEscrow.NotReleased.selector, held, BillEscrow.Status.Held));
        escrow.refundDelivered(held, uint128(USD), keccak256("x"));

        vm.prank(fulfiller);
        escrow.release(held, bytes32(0));
        uint256 refundBy = escrow.refundByOf(held);
        (, uint48 deliverBy,,,,,,) = escrow.orders(held);
        assertEq(refundBy, uint256(deliverBy) + 30 days);
        vm.warp(refundBy);
        vm.prank(refunder);
        vm.expectRevert(abi.encodeWithSelector(BillEscrow.AfterRefundBy.selector, refundBy, refundBy));
        escrow.refundDelivered(held, uint128(USD), keccak256("y"));
    }

    function test_refund_toBlockedPayer_failsAndStaysRetryable() public {
        bytes32 orderId = _fundBySender(alice, _order(alice, uint128(10 * USD), bytes32(0), 21));
        usd.blacklist(alice, true);
        vm.prank(fulfiller);
        vm.expectRevert("Blacklistable: blacklisted");
        escrow.refund(orderId, BillEscrow.RefundReason.BillerFailed);
        (,, BillEscrow.Status status,,,,,) = escrow.orders(orderId);
        assertEq(uint8(status), uint8(BillEscrow.Status.Held));

        usd.blacklist(alice, false);
        vm.prank(fulfiller);
        escrow.refund(orderId, BillEscrow.RefundReason.BillerFailed);
        assertEq(usd.balanceOf(alice), 1_000 * USD);
    }

    function test_refundDelivered_reserveShort_failsAndStaysRetryable() public {
        bytes32 orderId = _fundBySender(alice, _order(alice, uint128(10 * USD), bytes32(0), 22));
        vm.prank(fulfiller);
        escrow.release(orderId, bytes32(0));
        vm.prank(reserve);
        usd.approve(address(escrow), 0);
        vm.prank(refunder);
        vm.expectRevert();
        escrow.refundDelivered(orderId, uint128(10 * USD), keccak256("r"));
        // nothing was recorded: the same ref works once the reserve approves again
        assertFalse(escrow.refundRefUsed(keccak256("r")));
        vm.prank(reserve);
        usd.approve(address(escrow), type(uint256).max);
        vm.prank(refunder);
        escrow.refundDelivered(orderId, uint128(10 * USD), keccak256("r"));
    }

    // ------------------------------------------------------------------ limits

    function test_limits_itemPerPayerTotal() public {
        Order memory big = _order(alice, uint128(101 * USD), bytes32(0), 23);
        bytes memory q = _quote(big);
        vm.startPrank(alice);
        usd.approve(address(escrow), type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(HeldMoney.OverItemLimit.selector, 101 * USD, 100 * USD));
        escrow.fundBySender(big, q);
        vm.stopPrank();

        _fundBySender(alice, _order(alice, uint128(100 * USD), bytes32(0), 24));
        _fundBySender(alice, _order(alice, uint128(100 * USD), bytes32(0), 25));
        Order memory third = _order(alice, uint128(1 * USD), bytes32(0), 26);
        q = _quote(third);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(HeldMoney.OverHeldLimit.selector, alice, 200 * USD, 1 * USD, 200 * USD)
        );
        escrow.fundBySender(third, q);

        vm.prank(admin);
        escrow.setLimits(HeldMoney.Limits(uint128(100 * USD), uint128(200 * USD), uint128(210 * USD), uint128(2_000 * USD)));
        Order memory bobs = _order(bob, uint128(11 * USD), bytes32(0), 27);
        q = _quote(bobs);
        vm.startPrank(bob);
        usd.approve(address(escrow), type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(HeldMoney.OverTotalLimit.selector, 200 * USD, 11 * USD, 210 * USD));
        escrow.fundBySender(bobs, q);
        vm.stopPrank();
    }

    function test_limits_dailySettle_butRefundsStillWork() public {
        vm.prank(admin);
        escrow.setLimits(HeldMoney.Limits(uint128(100 * USD), uint128(200 * USD), uint128(5_000 * USD), uint128(50 * USD)));
        bytes32 a = _fundBySender(alice, _order(alice, uint128(40 * USD), bytes32(0), 28));
        bytes32 b = _fundBySender(alice, _order(alice, uint128(20 * USD), bytes32(0), 29));
        vm.prank(fulfiller);
        escrow.release(a, bytes32(0));
        uint256 day = vm.getBlockTimestamp() / 1 days;
        vm.prank(fulfiller);
        vm.expectRevert(
            abi.encodeWithSelector(HeldMoney.OverDailySettle.selector, day, 40 * USD, 20 * USD, 50 * USD)
        );
        escrow.release(b, bytes32(0));
        vm.prank(fulfiller);
        escrow.refund(b, BillEscrow.RefundReason.Other);
        _assertBooks();
    }

    function test_setLimits_onlyAdmin_insideCeilings() public {
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(HeldMoney.LimitAboveCeiling.selector, 1_001 * USD, 1_000 * USD));
        escrow.setLimits(HeldMoney.Limits(uint128(1_001 * USD), uint128(200 * USD), uint128(5_000 * USD), uint128(2_000 * USD)));

        vm.prank(pauser);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, pauser, bytes32(0))
        );
        escrow.setLimits(HeldMoney.Limits(uint128(1), uint128(1), uint128(1), uint128(1)));
    }

    function test_lowerLimits_neverBlockMoneyGoingBack() public {
        bytes32 orderId = _fundBySender(alice, _order(alice, uint128(90 * USD), bytes32(0), 30));
        vm.prank(admin);
        escrow.setLimits(HeldMoney.Limits(uint128(1), uint128(1), uint128(1), uint128(1)));
        (, uint48 deliverBy,,,,,,) = escrow.orders(orderId);
        vm.warp(deliverBy);
        escrow.refundExpired(orderId);
        assertEq(usd.balanceOf(alice), 1_000 * USD);
    }

    // ------------------------------------------------------------------ pause

    function test_pause_blocksIntakeAndSettle_neverRefunds() public {
        bytes32 a = _fundBySender(alice, _order(alice, uint128(10 * USD), bytes32(0), 31));
        bytes32 b = _fundBySender(alice, _order(alice, uint128(10 * USD), bytes32(0), 32));
        vm.startPrank(pauser);
        escrow.pauseIntake();
        escrow.pauseSettle();
        vm.stopPrank();

        Order memory o = _order(alice, uint128(10 * USD), bytes32(0), 33);
        bytes memory q = _quote(o);
        vm.startPrank(alice);
        usd.approve(address(escrow), o.amount);
        vm.expectRevert(HeldMoney.IntakeIsPaused.selector);
        escrow.fundBySender(o, q);
        vm.stopPrank();

        vm.prank(fulfiller);
        vm.expectRevert(HeldMoney.SettleIsPaused.selector);
        escrow.release(a, bytes32(0));

        vm.prank(refunder);
        escrow.refund(a, BillEscrow.RefundReason.Cancelled);
        (, uint48 deliverBy,,,,,,) = escrow.orders(b);
        vm.warp(deliverBy);
        escrow.refundExpired(b);
        assertEq(usd.balanceOf(alice), 1_000 * USD);

        vm.prank(pauser);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, pauser, bytes32(0))
        );
        escrow.unpauseIntake();
        vm.prank(admin);
        escrow.unpauseIntake();
        assertFalse(escrow.intakePaused());
    }

    // ------------------------------------------------------------------ odd tokens and strays

    function test_shortArrival_isRefused() public {
        usd.setSkimInto(address(escrow));
        Order memory o = _order(alice, uint128(10 * USD), bytes32(0), 34);
        bytes memory q = _quote(o);
        vm.startPrank(alice);
        usd.approve(address(escrow), o.amount);
        vm.expectRevert(abi.encodeWithSelector(HeldMoney.TokenCollectionFailed.selector, 10 * USD, 10 * USD - 1));
        escrow.fundBySender(o, q);
        vm.stopPrank();
    }

    function test_sweepExcess_onlyWhatIsAboveHeld() public {
        _fundBySender(alice, _order(alice, uint128(10 * USD), bytes32(0), 35));
        vm.prank(admin);
        vm.expectRevert(HeldMoney.ZeroAmount.selector);
        escrow.sweepExcess(admin);

        vm.prank(bob);
        usd.transfer(address(escrow), 3 * USD); // sent by mistake
        vm.prank(admin);
        escrow.sweepExcess(bob);
        assertEq(usd.balanceOf(bob), 1_000 * USD);
        _assertBooks();
    }

    function test_onlyAllowancesFundsFromAllowance() public {
        Order memory o = _order(alice, uint128(10 * USD), bytes32(0), 36);
        bytes memory q = _quote(o);
        vm.expectRevert(abi.encodeWithSelector(BillEscrow.NotAllowances.selector, address(this)));
        escrow.fundFromAllowance(o, q, alice, bytes32(uint256(1)));
    }

    function test_adminHandover_waitsOneDay() public {
        assertEq(escrow.defaultAdminDelay(), 1 days);
        vm.prank(admin);
        escrow.beginDefaultAdminTransfer(bob);
        vm.prank(bob);
        vm.expectRevert();
        escrow.acceptDefaultAdminTransfer();
        vm.warp(vm.getBlockTimestamp() + 1 days + 1);
        vm.prank(bob);
        escrow.acceptDefaultAdminTransfer();
        assertEq(escrow.defaultAdmin(), bob);
    }
}
