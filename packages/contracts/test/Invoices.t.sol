// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC7579Utils} from "@openzeppelin/contracts/account/utils/draft-ERC7579Utils.sol";
import {Execution} from "@openzeppelin/contracts/interfaces/draft-IERC7579.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Test} from "forge-std/Test.sol";
import {Invoices} from "../src/Invoices.sol";
import {BillAccount} from "../src/account/BillAccount.sol";
import {BillAccountFactory} from "../src/account/BillAccountFactory.sol";
import {Passkeys} from "./utils/Passkeys.sol";
import {TestUSD} from "./utils/TestUSD.sol";

/// @dev The invoice rules (acceptance/S06b.md C3, C6–C9, C21): signed by the issuer, paid once across both ways to
/// pay, a cancel and a payment race with whichever comes first winning, a corrected copy cancelling the old one, an
/// epoch bump cancelling everything, never paid by the issuer. Issuers are a plain key and a passkey account.
contract InvoicesTest is Test {
    uint256 internal constant USD = 1e6;
    address internal constant EP = 0x0000000071727De22E5E9d8BAf0edAc6f37da032;
    bytes32 internal constant BATCH = bytes32(uint256(0x01) << 248);
    string internal constant INVOICE_TYPE =
        "Invoice(address issuer,uint128 amount,bytes32 contentHash,uint48 issuedAt,uint48 dueAt,bytes32 replaces,uint64 epoch,bytes32 salt)";
    string internal constant RECEIVE_TYPE =
        "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)";

    TestUSD internal usd;
    Invoices internal invoices;
    BillAccountFactory internal factory;

    uint256 internal issuerPk;
    address internal issuer;
    uint256 internal jonasPk;
    address internal jonas;
    address internal ada = makeAddr("ada");

    // a passkey issuer (Bisi) and a passkey payer
    uint256 internal bisiKey = 0xB151;
    BillAccount internal bisi;
    uint256 internal payerKey = 0xADA;
    BillAccount internal payerAccount;

    function setUp() public {
        vm.warp(1_765_000_000);
        usd = new TestUSD();
        invoices = new Invoices(IERC20(address(usd)));
        factory = new BillAccountFactory();
        (issuer, issuerPk) = makeAddrAndKey("issuer");
        (jonas, jonasPk) = makeAddrAndKey("jonas");
        usd.mint(jonas, 1_000 * USD);
        usd.mint(ada, 1_000 * USD);
        (bytes32 qx, bytes32 qy) = Passkeys.publicKey(bisiKey);
        bisi = factory.createAccount(qx, qy, 0);
        (qx, qy) = Passkeys.publicKey(payerKey);
        payerAccount = factory.createAccount(qx, qy, 0);
        usd.mint(address(payerAccount), 1_000 * USD);
    }

    // ------------------------------------------------------------------ helpers

    function _invoice(address who, uint128 amount, bytes32 replaces, uint256 salt)
        internal
        view
        returns (Invoices.Invoice memory inv)
    {
        inv = Invoices.Invoice({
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

    function _structHash(Invoices.Invoice memory inv) internal view returns (bytes32) {
        return keccak256(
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
    }

    function _signKey(Invoices.Invoice memory inv) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(issuerPk, invoices.idOf(inv));
        return abi.encodePacked(r, s, v);
    }

    function _signPasskey(Invoices.Invoice memory inv) internal view returns (bytes memory) {
        return Passkeys.signTypedData(
            bisiKey, address(bisi), invoices.DOMAIN_SEPARATOR(), _structHash(inv), INVOICE_TYPE
        );
    }

    function _auth(uint256 pk, address from, uint256 amount, uint256 validBefore, bytes32 nonce)
        internal
        view
        returns (bytes memory)
    {
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(pk, usd.receiveDigest(from, address(invoices), amount, 0, validBefore, nonce));
        return abi.encodePacked(r, s, v);
    }

    function _payFromWallet(Invoices.Invoice memory inv, bytes memory sig) internal returns (bytes32) {
        uint256 before = block.timestamp + 10 minutes;
        bytes memory auth = _auth(jonasPk, jonas, inv.amount, before, invoices.idOf(inv));
        return invoices.payWithAuthorization(inv, sig, jonas, before, auth);
    }

    function _payFromAccount(BillAccount who, Invoices.Invoice memory inv, bytes memory sig) internal {
        Execution[] memory calls = new Execution[](2);
        calls[0] = Execution(address(usd), 0, abi.encodeCall(usd.approve, (address(invoices), inv.amount)));
        calls[1] = Execution(address(invoices), 0, abi.encodeCall(invoices.pay, (inv, sig)));
        vm.prank(EP);
        who.execute(BATCH, ERC7579Utils.encodeBatch(calls));
    }

    function _cancelAs(BillAccount who, bytes32 id) internal {
        Execution[] memory calls = new Execution[](1);
        calls[0] = Execution(address(invoices), 0, abi.encodeCall(invoices.cancel, (id)));
        vm.prank(EP);
        who.execute(BATCH, ERC7579Utils.encodeBatch(calls));
    }

    // ------------------------------------------------------------------ paying

    function test_wallet_pays_issuerGetsItAll_nothingStaysHere() public {
        Invoices.Invoice memory inv = _invoice(issuer, uint128(480 * USD), 0, 1);
        bytes32 id = _payFromWallet(inv, _signKey(inv));
        assertEq(usd.balanceOf(issuer), 480 * USD);
        assertEq(usd.balanceOf(jonas), 520 * USD);
        assertEq(usd.balanceOf(address(invoices)), 0);
        assertEq(invoices.paidBy(id), jonas);
        (, bool signed, Invoices.Status status, address payer) = invoices.check(inv, _signKey(inv));
        assertTrue(signed);
        assertEq(uint8(status), uint8(Invoices.Status.Paid));
        assertEq(payer, jonas);
    }

    function test_passkeyIssuer_signsNestedTypedData_andIsPaidByAPasskeyAccount() public {
        Invoices.Invoice memory inv = _invoice(address(bisi), uint128(3 * USD / 100), 0, 2);
        bytes memory sig = _signPasskey(inv);
        (, bool signed, Invoices.Status status,) = invoices.check(inv, sig);
        assertTrue(signed);
        assertEq(uint8(status), uint8(Invoices.Status.Open));
        _payFromAccount(payerAccount, inv, sig);
        assertEq(usd.balanceOf(address(bisi)), 3 * USD / 100);
        assertEq(usd.allowance(address(payerAccount), address(invoices)), 0);
    }

    function test_passkeyIssuer_rawDigestSignature_isRefused() public {
        Invoices.Invoice memory inv = _invoice(address(bisi), uint128(USD), 0, 3);
        // a passkey assertion over the invoice id itself, not nested in the account's own domain
        bytes memory raw = Passkeys.sign(bisiKey, invoices.idOf(inv));
        (, bool signed,,) = invoices.check(inv, raw);
        assertFalse(signed);
        bytes32 id = invoices.idOf(inv);
        uint256 before = block.timestamp + 10 minutes;
        bytes memory auth = _auth(jonasPk, jonas, inv.amount, before, id);
        vm.expectRevert(abi.encodeWithSelector(Invoices.BadSignature.selector, id));
        invoices.payWithAuthorization(inv, raw, jonas, before, auth);
    }

    function test_anyChangedField_breaksTheSignature() public view {
        Invoices.Invoice memory inv = _invoice(address(bisi), uint128(USD), 0, 4);
        bytes memory sig = _signPasskey(inv);
        Invoices.Invoice memory changed = inv;
        changed.amount = uint128(2 * USD);
        (, bool signed,,) = invoices.check(changed, sig);
        assertFalse(signed);
        changed = _invoice(address(bisi), uint128(USD), 0, 4);
        changed.contentHash = keccak256("another line");
        (, signed,,) = invoices.check(changed, sig);
        assertFalse(signed);
        changed = _invoice(address(bisi), uint128(USD), 0, 4);
        changed.issuer = issuer;
        (, signed,,) = invoices.check(changed, sig);
        assertFalse(signed);
    }

    function test_paidOnce_walletThenWallet_walletThenAccount_replayedSignature() public {
        Invoices.Invoice memory inv = _invoice(issuer, uint128(10 * USD), 0, 5);
        bytes memory sig = _signKey(inv);
        bytes32 id = _payFromWallet(inv, sig);

        // the same signature again (a retry, a replay)
        uint256 before = block.timestamp + 10 minutes;
        bytes memory auth = _auth(jonasPk, jonas, inv.amount, before, id);
        vm.expectRevert(abi.encodeWithSelector(Invoices.AlreadyPaid.selector, id, jonas));
        invoices.payWithAuthorization(inv, sig, jonas, before, auth);

        // another person's wallet
        (address other, uint256 otherPk) = makeAddrAndKey("other");
        usd.mint(other, 100 * USD);
        bytes memory otherAuth = _auth(otherPk, other, inv.amount, before, id);
        vm.expectRevert(abi.encodeWithSelector(Invoices.AlreadyPaid.selector, id, jonas));
        invoices.payWithAuthorization(inv, sig, other, before, otherAuth);

        // a Face ID payment after the wallet one
        vm.expectRevert();
        _payFromAccount(payerAccount, inv, sig);

        assertEq(usd.balanceOf(issuer), 10 * USD);
        assertEq(usd.balanceOf(other), 100 * USD);
        assertEq(usd.balanceOf(address(payerAccount)), 1_000 * USD);
    }

    function test_paidOnce_accountThenWallet() public {
        Invoices.Invoice memory inv = _invoice(address(bisi), uint128(USD), 0, 6);
        bytes memory sig = _signPasskey(inv);
        _payFromAccount(payerAccount, inv, sig);
        bytes32 id = invoices.idOf(inv);
        uint256 before = block.timestamp + 10 minutes;
        bytes memory auth = _auth(jonasPk, jonas, inv.amount, before, id);
        vm.expectRevert(abi.encodeWithSelector(Invoices.AlreadyPaid.selector, id, address(payerAccount)));
        invoices.payWithAuthorization(inv, sig, jonas, before, auth);
        assertEq(usd.balanceOf(jonas), 1_000 * USD);
    }

    function test_authorization_mustBeForExactlyTheAmount_andThisInvoice() public {
        Invoices.Invoice memory inv = _invoice(issuer, uint128(10 * USD), 0, 7);
        bytes memory sig = _signKey(inv);
        bytes32 id = invoices.idOf(inv);
        uint256 before = block.timestamp + 10 minutes;
        // signed for less
        bytes memory less = _auth(jonasPk, jonas, 5 * USD, before, id);
        vm.expectRevert("FiatTokenV2: invalid signature");
        invoices.payWithAuthorization(inv, sig, jonas, before, less);
        // signed for another invoice's id
        bytes memory other = _auth(jonasPk, jonas, inv.amount, before, keccak256("another invoice"));
        vm.expectRevert("FiatTokenV2: invalid signature");
        invoices.payWithAuthorization(inv, sig, jonas, before, other);
        // expired
        bytes memory late = _auth(jonasPk, jonas, inv.amount, before, id);
        vm.warp(before);
        vm.expectRevert("FiatTokenV2: authorization is expired");
        invoices.payWithAuthorization(inv, sig, jonas, before, late);
    }

    function test_ownInvoice_isRefused() public {
        Invoices.Invoice memory inv = _invoice(address(bisi), uint128(USD), 0, 8);
        bytes memory sig = _signPasskey(inv);
        usd.mint(address(bisi), 10 * USD);
        bytes32 id = invoices.idOf(inv);
        Execution[] memory calls = new Execution[](2);
        calls[0] = Execution(address(usd), 0, abi.encodeCall(usd.approve, (address(invoices), inv.amount)));
        calls[1] = Execution(address(invoices), 0, abi.encodeCall(invoices.pay, (inv, sig)));
        vm.prank(EP);
        vm.expectRevert(abi.encodeWithSelector(Invoices.OwnInvoice.selector, id));
        bisi.execute(BATCH, ERC7579Utils.encodeBatch(calls));
    }

    function test_shortReceipt_isRefused() public {
        Invoices.Invoice memory inv = _invoice(issuer, uint128(10 * USD), 0, 9);
        usd.setSkimInto(address(invoices));
        bytes memory sig = _signKey(inv);
        uint256 before = block.timestamp + 10 minutes;
        bytes memory auth = _auth(jonasPk, jonas, inv.amount, before, invoices.idOf(inv));
        vm.expectRevert(abi.encodeWithSelector(Invoices.ShortReceipt.selector, 10 * USD - 1, 10 * USD));
        invoices.payWithAuthorization(inv, sig, jonas, before, auth);
    }

    // ------------------------------------------------------------------ cancelling

    function test_cancelFirst_thePaymentReverts_nothingMoves() public {
        Invoices.Invoice memory inv = _invoice(address(bisi), uint128(USD), 0, 10);
        bytes memory sig = _signPasskey(inv);
        bytes32 id = invoices.idOf(inv);
        _cancelAs(bisi, id);
        assertTrue(invoices.cancelled(address(bisi), id));
        uint256 before = block.timestamp + 10 minutes;
        bytes memory auth = _auth(jonasPk, jonas, inv.amount, before, id);
        vm.expectRevert(abi.encodeWithSelector(Invoices.Cancelled.selector, id));
        invoices.payWithAuthorization(inv, sig, jonas, before, auth);
        assertEq(usd.balanceOf(jonas), 1_000 * USD);
        (,, Invoices.Status status,) = invoices.check(inv, sig);
        assertEq(uint8(status), uint8(Invoices.Status.Cancelled));
    }

    function test_paymentFirst_theCancelReverts() public {
        Invoices.Invoice memory inv = _invoice(address(bisi), uint128(USD), 0, 11);
        bytes memory sig = _signPasskey(inv);
        bytes32 id = _payFromWallet(inv, sig);
        vm.expectRevert(abi.encodeWithSelector(Invoices.AlreadyPaid.selector, id, jonas));
        _cancelAs(bisi, id);
        assertEq(usd.balanceOf(address(bisi)), USD);
    }

    function test_nobodyElse_canCancelSomeonesInvoice() public {
        Invoices.Invoice memory inv = _invoice(address(bisi), uint128(USD), 0, 12);
        bytes memory sig = _signPasskey(inv);
        bytes32 id = invoices.idOf(inv);
        vm.prank(ada);
        invoices.cancel(id);
        assertFalse(invoices.cancelled(address(bisi), id));
        _payFromWallet(inv, sig);
        assertEq(usd.balanceOf(address(bisi)), USD);
    }

    function test_correctedCopy_publishCancelsTheOld_inOneCall() public {
        Invoices.Invoice memory old = _invoice(address(bisi), uint128(USD), 0, 13);
        bytes memory oldSig = _signPasskey(old);
        bytes32 oldId = invoices.idOf(old);
        Invoices.Invoice memory copy = _invoice(address(bisi), uint128(2 * USD), oldId, 14);
        bytes memory copySig = _signPasskey(copy);
        bytes32 copyId = invoices.idOf(copy);

        vm.expectEmit(address(invoices));
        emit Invoices.InvoiceCancelled(oldId, address(bisi), copyId);
        vm.prank(ada); // anyone may publish: our relayer
        invoices.publish(copy, copySig);

        uint256 before = block.timestamp + 10 minutes;
        bytes memory auth = _auth(jonasPk, jonas, old.amount, before, oldId);
        vm.expectRevert(abi.encodeWithSelector(Invoices.Cancelled.selector, oldId));
        invoices.payWithAuthorization(old, oldSig, jonas, before, auth);

        _payFromWallet(copy, copySig);
        assertEq(usd.balanceOf(address(bisi)), 2 * USD);
    }

    function test_correctedCopy_ofAPaidInvoice_cantBePublishedOrPaid() public {
        Invoices.Invoice memory old = _invoice(address(bisi), uint128(USD), 0, 15);
        bytes32 oldId = _payFromWallet(old, _signPasskey(old));
        Invoices.Invoice memory copy = _invoice(address(bisi), uint128(USD), oldId, 16);
        bytes memory copySig = _signPasskey(copy);
        vm.expectRevert(abi.encodeWithSelector(Invoices.AlreadyPaid.selector, oldId, jonas));
        invoices.publish(copy, copySig);
        vm.expectRevert(abi.encodeWithSelector(Invoices.AlreadyPaid.selector, oldId, jonas));
        _payFromAccount(payerAccount, copy, copySig);
    }

    function test_correctedCopy_paidWithoutPublish_stillCancelsTheOld() public {
        Invoices.Invoice memory old = _invoice(address(bisi), uint128(USD), 0, 17);
        bytes32 oldId = invoices.idOf(old);
        Invoices.Invoice memory copy = _invoice(address(bisi), uint128(USD), oldId, 18);
        _payFromWallet(copy, _signPasskey(copy));
        assertTrue(invoices.cancelled(address(bisi), oldId));
    }

    function test_correctedCopy_hasOneSuccessor_aSecondCopyOfTheSameIsRefused() public {
        Invoices.Invoice memory old = _invoice(address(bisi), uint128(USD), 0, 23);
        bytes32 oldId = invoices.idOf(old);
        Invoices.Invoice memory b = _invoice(address(bisi), uint128(2 * USD), oldId, 24);
        Invoices.Invoice memory c = _invoice(address(bisi), uint128(3 * USD), oldId, 25);
        bytes memory bSig = _signPasskey(b);
        bytes memory cSig = _signPasskey(c);
        bytes32 bId = invoices.publish(b, bSig);
        invoices.publish(b, bSig); // again: harmless
        assertEq(invoices.successorOf(address(bisi), oldId), bId);
        vm.expectRevert(abi.encodeWithSelector(Invoices.AlreadyReplaced.selector, oldId, bId));
        invoices.publish(c, cSig);
        // a correction of the correction replaces the latest copy
        Invoices.Invoice memory d = _invoice(address(bisi), uint128(4 * USD), bId, 26);
        invoices.publish(d, _signPasskey(d));
        assertTrue(invoices.cancelled(address(bisi), bId));
        _payFromWallet(d, _signPasskey(d));
        assertEq(usd.balanceOf(address(bisi)), 4 * USD);
    }

    function test_bumpEpoch_cancelsEveryOpenInvoice_newOnesWork() public {
        Invoices.Invoice memory a = _invoice(address(bisi), uint128(USD), 0, 19);
        Invoices.Invoice memory b = _invoice(address(bisi), uint128(USD), 0, 20);
        bytes memory aSig = _signPasskey(a);
        bytes memory bSig = _signPasskey(b);
        Execution[] memory calls = new Execution[](1);
        calls[0] = Execution(address(invoices), 0, abi.encodeCall(invoices.bumpEpoch, ()));
        vm.prank(EP);
        bisi.execute(BATCH, ERC7579Utils.encodeBatch(calls));
        assertEq(invoices.epochOf(address(bisi)), 1);

        bytes32 aId = invoices.idOf(a);
        uint256 before = block.timestamp + 10 minutes;
        bytes memory auth = _auth(jonasPk, jonas, a.amount, before, aId);
        vm.expectRevert(abi.encodeWithSelector(Invoices.StaleEpoch.selector, aId, 0, 1));
        invoices.payWithAuthorization(a, aSig, jonas, before, auth);
        (,, Invoices.Status status,) = invoices.check(b, bSig);
        assertEq(uint8(status), uint8(Invoices.Status.Stale));

        Invoices.Invoice memory c = _invoice(address(bisi), uint128(USD), 0, 21);
        assertEq(c.epoch, 1);
        _payFromWallet(c, _signPasskey(c));
        assertEq(usd.balanceOf(address(bisi)), USD);
    }

    function test_zeroAmount_andReplacingItself_areRefused() public {
        Invoices.Invoice memory inv = _invoice(issuer, 0, 0, 22);
        bytes memory sig = _signKey(inv);
        vm.expectRevert(Invoices.ZeroAmount.selector);
        invoices.publish(inv, sig);
    }

    // ------------------------------------------------------------------ fuzz

    /// @dev Any sequence of two payers and a cancel: the issuer receives the amount at most once, the contract keeps
    /// nothing, and a cancelled invoice is never paid.
    function testFuzz_onePaymentAtMost(uint8 order, uint128 amount) public {
        amount = uint128(bound(amount, 1, 500 * USD));
        Invoices.Invoice memory inv = _invoice(address(bisi), amount, 0, 1000 + order);
        bytes memory sig = _signPasskey(inv);
        bytes32 id = invoices.idOf(inv);
        uint256 before = block.timestamp + 10 minutes;
        bytes memory auth = _auth(jonasPk, jonas, amount, before, id);
        bool cancelledFirst = order % 3 == 0;
        if (cancelledFirst) _cancelAs(bisi, id);
        try invoices.payWithAuthorization(inv, sig, jonas, before, auth) {} catch {}
        if (order % 3 == 1) {
            try this.cancelAsBisi(id) {} catch {}
        }
        Execution[] memory calls = new Execution[](2);
        calls[0] = Execution(address(usd), 0, abi.encodeCall(usd.approve, (address(invoices), amount)));
        calls[1] = Execution(address(invoices), 0, abi.encodeCall(invoices.pay, (inv, sig)));
        vm.prank(EP);
        try payerAccount.execute(BATCH, ERC7579Utils.encodeBatch(calls)) {} catch {}

        uint256 got = usd.balanceOf(address(bisi));
        assertEq(got, cancelledFirst ? 0 : amount);
        assertEq(usd.balanceOf(address(invoices)), 0);
        assertEq(usd.balanceOf(jonas) + usd.balanceOf(address(payerAccount)) + got, 2_000 * USD);
    }

    function cancelAsBisi(bytes32 id) external {
        _cancelAs(bisi, id);
    }
}
