// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {Allowances} from "../src/Allowances.sol";
import {CardHolds} from "../src/CardHolds.sol";
import {HeldMoney} from "../src/HeldMoney.sol";
import {Base} from "./Base.t.sol";

contract CardHoldsTest is Base {
    address internal cardKey;
    uint256 internal cardKeyPk;
    bytes32 internal card;
    bytes32 internal constant H1 = keccak256("purchase-1");

    function setUp() public override {
        super.setUp();
        (cardKey, cardKeyPk) = makeAddrAndKey("card-key");
        card = _grant(
            _allowance(alice, address(0), cardKey, uint128(150 * USD), uint128(100 * USD), uint128(1_000 * USD))
        );
    }

    function _state(bytes32 holdId)
        internal
        view
        returns (uint128 held, uint128 captured, uint128 returned, uint128 refunded, CardHolds.Status status)
    {
        (,,, held, captured, returned, refunded,,, status) = holds.holds(holdId);
    }

    // ------------------------------------------------------------------ the hold

    function test_hold_isMadeThroughAllowancesOnly() public {
        _hold(cardKeyPk, card, H1, uint128(50 * USD));
        (
            address account,
            uint48 createdAt,
            uint48 expiresAt,,,,,
            bytes32 allowanceId,
            uint8 kind,
            CardHolds.Status st
        ) = holds.holds(H1);
        assertEq(account, alice);
        assertEq(createdAt, vm.getBlockTimestamp());
        assertEq(expiresAt, vm.getBlockTimestamp() + 8 days);
        assertEq(allowanceId, card);
        assertEq(kind, 5);
        assertEq(uint8(st), uint8(CardHolds.Status.Open));
        assertEq(usd.balanceOf(alice), 950 * USD);
        _assertBooks();

        vm.expectRevert(abi.encodeWithSelector(CardHolds.NotAllowances.selector, address(this)));
        holds.hold(keccak256("x"), alice, card, uint128(USD), 5, uint48(vm.getBlockTimestamp() + 1 days));
    }

    function test_hold_onePerPurchase_andLifeBounds() public {
        _hold(cardKeyPk, card, H1, uint128(10 * USD));
        uint48 expiresAt = uint48(vm.getBlockTimestamp() + 8 days);
        uint256 deadline = vm.getBlockTimestamp() + 30;
        bytes memory sig = _sign(
            cardKeyPk, allowances.hashHold(card, H1, uint128(10 * USD), uint128(10 * USD), 5, expiresAt, deadline)
        );
        vm.expectRevert(abi.encodeWithSelector(Allowances.AlreadySpent.selector, H1));
        allowances.holdWithSig(card, H1, uint128(10 * USD), uint128(10 * USD), 5, expiresAt, deadline, sig);

        bytes32 h2 = keccak256("purchase-2");
        uint48 tooLong = uint48(vm.getBlockTimestamp() + 32 days);
        sig =
            _sign(cardKeyPk, allowances.hashHold(card, h2, uint128(10 * USD), uint128(10 * USD), 5, tooLong, deadline));
        vm.expectRevert(
            abi.encodeWithSelector(
                CardHolds.HoldLifeOutOfRange.selector,
                tooLong,
                vm.getBlockTimestamp() + 1 minutes,
                vm.getBlockTimestamp() + 31 days
            )
        );
        allowances.holdWithSig(card, h2, uint128(10 * USD), uint128(10 * USD), 5, tooLong, deadline, sig);
    }

    function test_hold_overItemLimit() public {
        Allowances.Allowance memory a =
            _allowance(alice, address(0), cardKey, uint128(500 * USD), uint128(150 * USD), uint128(1_000 * USD));
        a.salt = 9;
        bytes32 big = _grant(a);
        uint48 expiresAt = uint48(vm.getBlockTimestamp() + 8 days);
        uint256 deadline = vm.getBlockTimestamp() + 30;
        bytes memory sig = _sign(
            cardKeyPk, allowances.hashHold(big, H1, uint128(101 * USD), uint128(101 * USD), 5, expiresAt, deadline)
        );
        vm.expectRevert(abi.encodeWithSelector(HeldMoney.OverItemLimit.selector, 101 * USD, 100 * USD));
        allowances.holdWithSig(big, H1, uint128(101 * USD), uint128(101 * USD), 5, expiresAt, deadline, sig);
    }

    // ------------------------------------------------------------------ following the issuer

    function test_capture_inParts_neverAboveHeld() public {
        _hold(cardKeyPk, card, H1, uint128(50 * USD));
        vm.prank(settler);
        holds.capture(H1, uint128(30 * USD), keccak256("cap-1"));
        vm.prank(settler);
        vm.expectRevert(abi.encodeWithSelector(CardHolds.OverHeld.selector, H1, 21 * USD, 20 * USD));
        holds.capture(H1, uint128(21 * USD), keccak256("cap-2"));
        vm.prank(settler);
        vm.expectRevert(abi.encodeWithSelector(CardHolds.RefAlreadyUsed.selector, keccak256("cap-1")));
        holds.capture(H1, uint128(5 * USD), keccak256("cap-1"));
        vm.prank(settler);
        holds.capture(H1, uint128(20 * USD), keccak256("cap-3"));

        (uint128 held, uint128 captured,,, CardHolds.Status st) = _state(H1);
        assertEq(held, 0);
        assertEq(captured, 50 * USD);
        assertEq(uint8(st), uint8(CardHolds.Status.Closed));
        assertEq(usd.balanceOf(settlement), 50 * USD);
        _assertBooks();
    }

    function test_capture_refusals() public {
        _hold(cardKeyPk, card, H1, uint128(50 * USD));
        bytes32 settlerRole = holds.SETTLER_ROLE();
        vm.prank(refunder);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, refunder, settlerRole)
        );
        holds.capture(H1, uint128(USD), keccak256("c"));

        (,, uint48 expiresAt,,,,,,,) = holds.holds(H1);
        vm.warp(expiresAt);
        vm.prank(settler);
        vm.expectRevert(abi.encodeWithSelector(CardHolds.AfterExpiry.selector, expiresAt, expiresAt));
        holds.capture(H1, uint128(USD), keccak256("c"));
    }

    function test_partCharge_thenRestComesBack() public {
        _hold(cardKeyPk, card, H1, uint128(50 * USD));
        vm.prank(settler);
        holds.capture(H1, uint128(42 * USD), keccak256("cap"));
        vm.prank(settler);
        holds.release(H1, uint128(8 * USD), CardHolds.ReturnReason.IssuerDropped, keccak256("drop"));
        (uint128 held, uint128 captured, uint128 returned,, CardHolds.Status st) = _state(H1);
        assertEq(held, 0);
        assertEq(captured, 42 * USD);
        assertEq(returned, 8 * USD);
        assertEq(uint8(st), uint8(CardHolds.Status.Closed));
        assertEq(usd.balanceOf(alice), 958 * USD);
        assertEq(allowances.spentIn(card, 0), 42 * USD);
        _assertBooks();
    }

    function test_releaseExpired_byAnyone() public {
        _hold(cardKeyPk, card, H1, uint128(50 * USD));
        (,, uint48 expiresAt,,,,,,,) = holds.holds(H1);
        vm.expectRevert(abi.encodeWithSelector(CardHolds.BeforeExpiry.selector, vm.getBlockTimestamp(), expiresAt));
        holds.releaseExpired(H1);
        vm.warp(expiresAt);
        vm.prank(bob);
        holds.releaseExpired(H1);
        assertEq(usd.balanceOf(alice), 1_000 * USD);
        vm.expectRevert(abi.encodeWithSelector(CardHolds.NotOpen.selector, H1, CardHolds.Status.Closed));
        holds.releaseExpired(H1);
        _assertBooks();
    }

    function test_refundCaptured_fromReserve_cumulative_window() public {
        _hold(cardKeyPk, card, H1, uint128(50 * USD));
        vm.prank(settler);
        holds.capture(H1, uint128(50 * USD), keccak256("cap"));

        vm.prank(refunder);
        holds.refundCaptured(H1, uint128(20 * USD), keccak256("ref-1"));
        vm.prank(settler);
        vm.expectRevert(abi.encodeWithSelector(CardHolds.OverRefund.selector, H1, 20 * USD, 31 * USD, 50 * USD));
        holds.refundCaptured(H1, uint128(31 * USD), keccak256("ref-2"));
        vm.prank(settler);
        vm.expectRevert(abi.encodeWithSelector(CardHolds.RefAlreadyUsed.selector, keccak256("ref-1")));
        holds.refundCaptured(H1, uint128(1 * USD), keccak256("ref-1"));

        (, uint48 createdAt,,,,,,,,) = holds.holds(H1);
        vm.warp(uint256(createdAt) + 180 days);
        vm.prank(settler);
        vm.expectRevert(
            abi.encodeWithSelector(
                CardHolds.AfterRefundBy.selector, vm.getBlockTimestamp(), uint256(createdAt) + 180 days
            )
        );
        holds.refundCaptured(H1, uint128(1 * USD), keccak256("ref-3"));
        assertEq(usd.balanceOf(alice), 970 * USD);
    }

    // ------------------------------------------------------------------ what an account owes

    function test_owed_blocksEveryCardOfTheAccount_untilPaid() public {
        _hold(cardKeyPk, card, H1, uint128(10 * USD));
        vm.prank(settler);
        holds.capture(H1, uint128(10 * USD), keccak256("cap"));
        // the shop charged 4 more than was held
        vm.prank(settler);
        holds.recordOwed(keccak256("over-1"), card, uint128(4 * USD));
        assertEq(holds.owed(alice), 4 * USD);

        // a new card (a new allowance) of the same account can't escape it
        Allowances.Allowance memory a =
            _allowance(alice, address(0), cardKey, uint128(150 * USD), uint128(100 * USD), uint128(1_000 * USD));
        a.salt = 2;
        bytes32 card2 = _grant(a);
        uint48 expiresAt = uint48(vm.getBlockTimestamp() + 8 days);
        uint256 deadline = vm.getBlockTimestamp() + 30;
        bytes32 h2 = keccak256("purchase-2");
        bytes memory sig = _sign(
            cardKeyPk, allowances.hashHold(card2, h2, uint128(5 * USD), uint128(5 * USD), 5, expiresAt, deadline)
        );
        vm.expectRevert(abi.encodeWithSelector(CardHolds.OwedOpen.selector, alice, 4 * USD));
        allowances.holdWithSig(card2, h2, uint128(5 * USD), uint128(5 * USD), 5, expiresAt, deadline, sig);

        vm.startPrank(alice);
        usd.approve(address(holds), 4 * USD);
        vm.expectRevert(abi.encodeWithSelector(CardHolds.OverOwed.selector, alice, 5 * USD, 4 * USD));
        holds.payOwed(alice, uint128(5 * USD));
        holds.payOwed(alice, uint128(4 * USD));
        vm.stopPrank();
        assertEq(holds.owed(alice), 0);
        assertEq(usd.balanceOf(settlement), 14 * USD);

        _hold(cardKeyPk, card2, h2, uint128(5 * USD));
        _assertBooks();
    }

    function test_owed_recordRules() public {
        // Recording takes nothing from the account, so a forced charge above any item ceiling is still recorded
        // in full (Codex review #4).
        vm.prank(settler);
        holds.recordOwed(keccak256("big"), card, uint128(1_001 * USD));
        assertEq(holds.owed(alice), 1_001 * USD);
        vm.prank(settler);
        vm.expectRevert(abi.encodeWithSelector(CardHolds.UnknownCard.selector, keccak256("no card")));
        holds.recordOwed(keccak256("o"), keccak256("no card"), uint128(USD));
        vm.prank(settler);
        holds.recordOwed(keccak256("o"), card, uint128(USD));
        vm.prank(settler);
        vm.expectRevert(abi.encodeWithSelector(CardHolds.RefAlreadyUsed.selector, keccak256("o")));
        holds.recordOwed(keccak256("o"), card, uint128(USD));
        vm.prank(refunder);
        vm.expectRevert();
        holds.recordOwed(keccak256("p"), card, uint128(USD));
    }

    function test_clearOwed_andRefundPaidOwed() public {
        vm.prank(settler);
        holds.recordOwed(keccak256("o1"), card, uint128(6 * USD));
        vm.prank(settler);
        holds.clearOwed(keccak256("clear"), alice, uint128(2 * USD));
        assertEq(holds.owed(alice), 4 * USD);

        vm.startPrank(alice);
        usd.approve(address(holds), 4 * USD);
        holds.payOwed(alice, uint128(4 * USD));
        vm.stopPrank();

        // the shop refunded that charge after the account paid it
        vm.prank(refunder);
        vm.expectRevert(abi.encodeWithSelector(CardHolds.OverPaidOwed.selector, alice, 5 * USD, 4 * USD));
        holds.refundPaidOwed(keccak256("r1"), alice, uint128(5 * USD));
        vm.prank(refunder);
        holds.refundPaidOwed(keccak256("r1"), alice, uint128(4 * USD));
        assertEq(usd.balanceOf(alice), 1_000 * USD);
        vm.prank(refunder);
        vm.expectRevert(abi.encodeWithSelector(CardHolds.OverPaidOwed.selector, alice, 1, 0));
        holds.refundPaidOwed(keccak256("r2"), alice, 1);
    }

    // ------------------------------------------------------------------ pause

    function test_pause_neverBlocksAReturn() public {
        _hold(cardKeyPk, card, H1, uint128(50 * USD));
        bytes32 h2 = keccak256("purchase-2");
        _hold(cardKeyPk, card, h2, uint128(20 * USD));
        vm.prank(settler);
        holds.capture(h2, uint128(20 * USD), keccak256("cap-h2"));

        vm.startPrank(pauser);
        holds.pauseIntake();
        holds.pauseSettle();
        vm.stopPrank();

        vm.prank(settler);
        vm.expectRevert(HeldMoney.SettleIsPaused.selector);
        holds.capture(H1, uint128(USD), keccak256("c"));

        uint48 expiresAt = uint48(vm.getBlockTimestamp() + 8 days);
        uint256 deadline = vm.getBlockTimestamp() + 30;
        bytes32 h3 = keccak256("purchase-3");
        bytes memory sig =
            _sign(cardKeyPk, allowances.hashHold(card, h3, uint128(USD), uint128(USD), 5, expiresAt, deadline));
        vm.expectRevert(HeldMoney.IntakeIsPaused.selector);
        allowances.holdWithSig(card, h3, uint128(USD), uint128(USD), 5, expiresAt, deadline, sig);

        vm.prank(refunder);
        holds.release(H1, uint128(10 * USD), CardHolds.ReturnReason.Cancelled, keccak256("r"));
        vm.prank(refunder);
        holds.refundCaptured(h2, uint128(20 * USD), keccak256("rc"));
        vm.warp(expiresAt);
        holds.releaseExpired(H1);
        assertEq(usd.balanceOf(alice), 1_000 * USD);
        _assertBooks();
    }
}
