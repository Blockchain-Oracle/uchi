// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Test} from "forge-std/Test.sol";
import {InvoiceInbox, InvoiceInboxes} from "../src/InvoiceInboxes.sol";
import {Invoices} from "../src/Invoices.sol";
import {BillAccount} from "../src/account/BillAccount.sol";
import {BillAccountFactory} from "../src/account/BillAccountFactory.sol";
import {Passkeys} from "./utils/Passkeys.sol";
import {TestUSD} from "./utils/TestUSD.sol";

/// @dev Paying an invoice by plain transfer to its own address: the address is known before anything exists, the
/// total pays the invoice through `Invoices` (signature checked), anything above it and anything sent after it can't
/// be paid reaches only the issuer, and a short transfer waits for the rest.
contract InvoiceInboxesTest is Test {
    uint256 internal constant USD = 1e6;
    string internal constant INVOICE_TYPE =
        "Invoice(address issuer,uint128 amount,bytes32 contentHash,uint48 issuedAt,uint48 dueAt,bytes32 replaces,uint64 epoch,bytes32 salt)";

    TestUSD internal usd;
    Invoices internal invoices;
    InvoiceInboxes internal inboxes;

    uint256 internal issuerPk;
    address internal issuer;
    address internal client = makeAddr("client");
    address internal anyone = makeAddr("anyone");

    function setUp() public {
        vm.warp(1_765_000_000);
        usd = new TestUSD();
        invoices = new Invoices(IERC20(address(usd)));
        inboxes = new InvoiceInboxes(invoices);
        (issuer, issuerPk) = makeAddrAndKey("issuer");
        usd.mint(client, 1_000 * USD);
    }

    function _invoice(address who, uint128 amount, bytes32 replaces, uint256 salt)
        internal
        view
        returns (Invoices.Invoice memory)
    {
        return Invoices.Invoice({
            issuer: who,
            amount: amount,
            contentHash: keccak256(abi.encodePacked("snapshot", salt)),
            issuedAt: uint48(block.timestamp),
            dueAt: uint48(block.timestamp + 14 days),
            replaces: replaces,
            epoch: invoices.epochOf(who),
            salt: bytes32(salt)
        });
    }

    function _sign(Invoices.Invoice memory inv) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(issuerPk, invoices.idOf(inv));
        return abi.encodePacked(r, s, v);
    }

    function _send(address to, uint256 amount) internal {
        vm.prank(client);
        usd.transfer(to, amount);
    }

    // ------------------------------------------------------------------ paying

    function test_plainTransfer_paysTheInvoice_issuerGetsAll_nothingStays() public {
        Invoices.Invoice memory inv = _invoice(issuer, uint128(2 * USD), 0, 1);
        bytes32 id = invoices.idOf(inv);
        address at = inboxes.inboxOf(id);
        assertEq(at.code.length, 0, "known before it exists");
        _send(at, 2 * USD);

        vm.prank(anyone);
        InvoiceInbox inbox = inboxes.pay(inv, _sign(inv));
        assertEq(address(inbox), at);
        assertEq(usd.balanceOf(issuer), 2 * USD);
        assertEq(usd.balanceOf(at), 0);
        assertEq(usd.balanceOf(address(invoices)), 0);
        assertEq(invoices.paidBy(id), at);
        (,, Invoices.Status status,) = invoices.check(inv, _sign(inv));
        assertEq(uint8(status), uint8(Invoices.Status.Paid));
    }

    function test_moreThanTheTotal_theRestGoesToTheIssuer() public {
        Invoices.Invoice memory inv = _invoice(issuer, uint128(2 * USD), 0, 2);
        address at = inboxes.inboxOf(invoices.idOf(inv));
        _send(at, 3 * USD);
        inboxes.pay(inv, _sign(inv));
        assertEq(usd.balanceOf(issuer), 3 * USD);
        assertEq(usd.balanceOf(at), 0);
    }

    function test_shortTransfer_waits_thenTheRestPays() public {
        Invoices.Invoice memory inv = _invoice(issuer, uint128(2 * USD), 0, 3);
        bytes memory sig = _sign(inv);
        address at = inboxes.inboxOf(invoices.idOf(inv));
        _send(at, 1 * USD);
        vm.expectRevert();
        inboxes.pay(inv, sig);
        assertEq(usd.balanceOf(at), 1 * USD, "the short transfer stays for the rest");
        vm.expectRevert(abi.encodeWithSelector(InvoiceInbox.StillPayable.selector, invoices.idOf(inv)));
        inboxes.sweep(inv);
        _send(at, 1 * USD);
        inboxes.pay(inv, sig);
        assertEq(usd.balanceOf(issuer), 2 * USD);
    }

    function test_paidTwice_theSecondReverts() public {
        Invoices.Invoice memory inv = _invoice(issuer, uint128(2 * USD), 0, 4);
        bytes memory sig = _sign(inv);
        bytes32 id = invoices.idOf(inv);
        address at = inboxes.inboxOf(id);
        _send(at, 4 * USD);
        inboxes.pay(inv, sig);
        _send(at, 2 * USD);
        vm.expectRevert(abi.encodeWithSelector(Invoices.AlreadyPaid.selector, id, at));
        inboxes.pay(inv, sig);
        // a second transfer after it's paid can only reach the issuer
        inboxes.sweep(inv);
        assertEq(usd.balanceOf(issuer), 6 * USD);
        assertEq(usd.balanceOf(at), 0);
    }

    function test_paidAnotherWay_aLateTransfer_isSweptToTheIssuer() public {
        Invoices.Invoice memory inv = _invoice(issuer, uint128(2 * USD), 0, 5);
        bytes memory sig = _sign(inv);
        address at = inboxes.inboxOf(invoices.idOf(inv));
        vm.startPrank(client);
        usd.approve(address(invoices), 2 * USD);
        invoices.pay(inv, sig);
        usd.transfer(at, 2 * USD);
        vm.stopPrank();
        vm.expectRevert();
        inboxes.pay(inv, sig);
        inboxes.sweep(inv);
        assertEq(usd.balanceOf(issuer), 4 * USD);
    }

    function test_cancelled_orReplaced_orStale_isSweptToTheIssuer() public {
        // cancelled
        Invoices.Invoice memory a = _invoice(issuer, uint128(2 * USD), 0, 6);
        address atA = inboxes.inboxOf(invoices.idOf(a));
        _send(atA, 2 * USD);
        bytes memory sigA = _sign(a);
        bytes32 idA = invoices.idOf(a);
        vm.prank(issuer);
        invoices.cancel(idA);
        vm.expectRevert(abi.encodeWithSelector(Invoices.Cancelled.selector, idA));
        inboxes.pay(a, sigA);
        inboxes.sweep(a);
        assertEq(usd.balanceOf(issuer), 2 * USD);

        // replaced by a corrected copy, which is then paid through its own address
        Invoices.Invoice memory b = _invoice(issuer, uint128(2 * USD), 0, 7);
        Invoices.Invoice memory b2 = _invoice(issuer, uint128(3 * USD), invoices.idOf(b), 8);
        address atB = inboxes.inboxOf(invoices.idOf(b));
        address atB2 = inboxes.inboxOf(invoices.idOf(b2));
        _send(atB, 1 * USD);
        _send(atB2, 3 * USD);
        inboxes.pay(b2, _sign(b2));
        inboxes.sweep(b);
        assertEq(usd.balanceOf(issuer), 6 * USD);
        assertEq(usd.balanceOf(atB), 0);

        // stale: the issuer bumped its epoch
        Invoices.Invoice memory c = _invoice(issuer, uint128(2 * USD), 0, 9);
        address atC = inboxes.inboxOf(invoices.idOf(c));
        _send(atC, 2 * USD);
        vm.prank(issuer);
        invoices.bumpEpoch();
        inboxes.sweep(c);
        assertEq(usd.balanceOf(issuer), 8 * USD);
    }

    function test_aFullyFundedOpenInvoice_cantBeSwept() public {
        Invoices.Invoice memory inv = _invoice(issuer, uint128(2 * USD), 0, 20);
        bytes32 id = invoices.idOf(inv);
        _send(inboxes.inboxOf(id), 5 * USD);
        vm.expectRevert(abi.encodeWithSelector(InvoiceInbox.StillPayable.selector, id));
        inboxes.sweep(inv);
    }

    function test_aCorrection_ofAPaidInvoice_isSwept() public {
        Invoices.Invoice memory b = _invoice(issuer, uint128(2 * USD), 0, 21);
        Invoices.Invoice memory b2 = _invoice(issuer, uint128(3 * USD), invoices.idOf(b), 22);
        bytes memory sigB = _sign(b);
        bytes memory sigB2 = _sign(b2);
        bytes32 idB = invoices.idOf(b);
        address atB2 = inboxes.inboxOf(invoices.idOf(b2));
        vm.startPrank(client);
        usd.approve(address(invoices), 2 * USD);
        invoices.pay(b, sigB);
        usd.transfer(atB2, 3 * USD);
        vm.stopPrank();
        vm.expectRevert(abi.encodeWithSelector(Invoices.AlreadyPaid.selector, idB, client));
        inboxes.pay(b2, sigB2);
        inboxes.sweep(b2);
        assertEq(usd.balanceOf(issuer), 5 * USD);
    }

    function test_competingCorrections_theOneThatLost_isSwept() public {
        Invoices.Invoice memory b = _invoice(issuer, uint128(2 * USD), 0, 23);
        bytes32 idB = invoices.idOf(b);
        Invoices.Invoice memory won = _invoice(issuer, uint128(3 * USD), idB, 24);
        Invoices.Invoice memory lost = _invoice(issuer, uint128(4 * USD), idB, 25);
        bytes memory sigWon = _sign(won);
        bytes memory sigLost = _sign(lost);
        bytes32 idLost = invoices.idOf(lost);
        address atLost = inboxes.inboxOf(idLost);
        _send(atLost, 4 * USD);
        vm.expectRevert(abi.encodeWithSelector(InvoiceInbox.StillPayable.selector, idLost));
        inboxes.sweep(lost);
        invoices.publish(won, sigWon);
        vm.expectRevert(abi.encodeWithSelector(Invoices.AlreadyReplaced.selector, idB, invoices.idOf(won)));
        inboxes.pay(lost, sigLost);
        inboxes.sweep(lost);
        assertEq(usd.balanceOf(issuer), 4 * USD);
    }

    function test_onlyItsOwnInvoice() public {
        Invoices.Invoice memory inv = _invoice(issuer, uint128(2 * USD), 0, 10);
        Invoices.Invoice memory other = _invoice(issuer, uint128(1 * USD), 0, 11);
        bytes32 id = invoices.idOf(inv);
        InvoiceInbox inbox = inboxes.deploy(id);
        _send(address(inbox), 2 * USD);
        bytes memory sigOther = _sign(other);
        bytes32 otherId = invoices.idOf(other);
        vm.expectRevert(abi.encodeWithSelector(InvoiceInbox.WrongInvoice.selector, id, otherId));
        inbox.pay(other, sigOther);
        // a changed amount is a different invoice, so the signature can't be stretched either
        bytes memory sig = _sign(inv);
        Invoices.Invoice memory cheaper = inv;
        cheaper.amount = uint128(1 * USD);
        vm.expectRevert();
        inbox.pay(cheaper, sig);
        cheaper.amount = uint128(2 * USD); // the same struct in memory: back to what was signed
        inbox.pay(inv, sig);
        assertEq(usd.balanceOf(issuer), 2 * USD);
    }

    function test_aBadSignature_isRefused_theMoneyStays() public {
        Invoices.Invoice memory inv = _invoice(issuer, uint128(2 * USD), 0, 12);
        address at = inboxes.inboxOf(invoices.idOf(inv));
        _send(at, 2 * USD);
        (, uint256 otherPk) = makeAddrAndKey("other");
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(otherPk, invoices.idOf(inv));
        vm.expectRevert(abi.encodeWithSelector(Invoices.BadSignature.selector, invoices.idOf(inv)));
        inboxes.pay(inv, abi.encodePacked(r, s, v));
        assertEq(usd.balanceOf(at), 2 * USD);
    }

    function test_passkeyIssuer_isPaidByTransfer() public {
        BillAccountFactory factory = new BillAccountFactory();
        uint256 key = 0xB151;
        (bytes32 qx, bytes32 qy) = Passkeys.publicKey(key);
        BillAccount bisi = factory.createAccount(qx, qy, 0);
        Invoices.Invoice memory inv = _invoice(address(bisi), uint128(5 * USD), 0, 13);
        bytes32 structHash = keccak256(
            abi.encode(
                invoices.INVOICE_TYPEHASH(),
                inv.issuer,
                inv.amount,
                inv.contentHash,
                inv.issuedAt,
                inv.dueAt,
                inv.replaces,
                inv.epoch,
                inv.salt
            )
        );
        bytes memory sig =
            Passkeys.signTypedData(key, address(bisi), invoices.DOMAIN_SEPARATOR(), structHash, INVOICE_TYPE);
        address at = inboxes.inboxOf(invoices.idOf(inv));
        _send(at, 5 * USD);
        inboxes.pay(inv, sig);
        assertEq(usd.balanceOf(address(bisi)), 5 * USD);
    }

    function test_coinAndOtherTokens_reachTheIssuer() public {
        Invoices.Invoice memory inv = _invoice(issuer, uint128(2 * USD), 0, 14);
        address at = inboxes.inboxOf(invoices.idOf(inv));
        vm.deal(at, 1 ether);
        TestUSD other = new TestUSD();
        other.mint(at, 7);
        _send(at, 2 * USD);
        InvoiceInbox inbox = inboxes.pay(inv, _sign(inv));
        assertEq(issuer.balance, 1 ether);
        inbox.sweepToken(inv, IERC20(address(other)));
        assertEq(other.balanceOf(issuer), 7);
    }
}
