// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {ERC7579Utils} from "@openzeppelin/contracts/account/utils/draft-ERC7579Utils.sol";
import {Execution} from "@openzeppelin/contracts/interfaces/draft-IERC7579.sol";
import {IERC7821} from "@openzeppelin/contracts/interfaces/draft-IERC7821.sol";
import {PackedUserOperation} from "@openzeppelin/contracts/interfaces/IERC4337.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Allowances} from "../../src/Allowances.sol";
import {BillEscrow} from "../../src/BillEscrow.sol";
import {BillPaymaster} from "../../src/BillPaymaster.sol";
import {CardHolds} from "../../src/CardHolds.sol";
import {HeldMoney} from "../../src/HeldMoney.sol";
import {Invoices} from "../../src/Invoices.sol";
import {BillAccount} from "../../src/account/BillAccount.sol";
import {BillAccountFactory} from "../../src/account/BillAccountFactory.sol";
import {Order} from "../../src/interfaces/IBillEscrow.sol";
import {UchiDeploy} from "../../script/UchiDeploy.sol";
import {Passkeys} from "../utils/Passkeys.sol";

interface ITUSD8 is IERC20 {
    function configureMinter(address minter, uint256 allowed) external returns (bool);
    function mint(address to, uint256 amount) external returns (bool);
    function nonces(address owner) external view returns (uint256);
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function permit(address owner, address spender, uint256 value, uint256 deadline, bytes calldata signature) external;
}

interface IEntryPointV07 {
    function handleOps(PackedUserOperation[] calldata ops, address payable beneficiary) external;
    function getUserOpHash(PackedUserOperation calldata op) external view returns (bytes32);
    function getNonce(address sender, uint192 key) external view returns (uint256);
    function balanceOf(address account) external view returns (uint256);
}

/// @dev Uchi on a fork of Aevum testnet (pinned block): the real tUSD8 (FiatToken v2.2, ERC-1271 signatures) and the
/// real EntryPoint v0.7, with the same deploy routine and limits as the deploy script.
contract AevumForkTest is Test, UchiDeploy {
    uint256 internal constant USD = 1e6;
    uint256 internal constant FORK_BLOCK = 5_297_574;
    ITUSD8 internal constant TUSD8 = ITUSD8(0x456569838f1d43009A91ebA4263147Afd7233483);
    address internal constant MASTER_MINTER = 0x4d4b7031D35B74215bebe33F6AF6e682Ea99d0b1;
    IEntryPointV07 internal constant EP = IEntryPointV07(0x0000000071727De22E5E9d8BAf0edAc6f37da032);
    bytes32 internal constant BATCH = bytes32(uint256(0x01) << 248);

    Allowances internal allowances;
    BillEscrow internal escrow;
    CardHolds internal holds;
    BillAccountFactory internal factory;
    BillPaymaster internal paymaster;

    address internal admin = makeAddr("admin");
    address internal settlement = makeAddr("settlement");
    address internal reserve = makeAddr("reserve");
    address internal fulfiller = makeAddr("fulfiller");
    address internal settler = makeAddr("settler");
    address payable internal bundler = payable(makeAddr("bundler"));
    uint256 internal quoterPk;
    uint256 internal sponsorPk;
    uint256 internal cardKeyPk;
    uint256 internal passkeyPk = 0xC0FFEE;
    bytes32 internal qx;
    bytes32 internal qy;
    uint256 internal salt;

    function setUp() public {
        vm.createSelectFork("aevum", FORK_BLOCK);
        address quoter;
        address sponsor;
        (quoter, quoterPk) = makeAddrAndKey("quoter");
        (sponsor, sponsorPk) = makeAddrAndKey("paymaster-signer");
        (, cardKeyPk) = makeAddrAndKey("card-key");
        (qx, qy) = Passkeys.publicKey(passkeyPk);

        Params memory p;
        p.token = TUSD8;
        p.settlement = settlement;
        p.reserve = reserve;
        p.admin = admin;
        p.billCeilings = Ceilings(1_000 * USD, 2_000 * USD, 50_000 * USD, 20_000 * USD);
        p.billLimits =
            HeldMoney.Limits(uint128(100 * USD), uint128(200 * USD), uint128(5_000 * USD), uint128(2_000 * USD));
        p.billWindows = BillEscrow.Windows(2 minutes, 48 hours, 30 days);
        p.cardCeilings = p.billCeilings;
        p.cardLimits = p.billLimits;
        p.cardWindows = CardHolds.Windows(1 minutes, 31 days, 180 days);
        p.paymasterSigner = sponsor;
        p.paymasterMaxCostPerOp = 0.05 ether;
        Deployed memory d = _deployUchi(p, address(this));
        (allowances, escrow, holds, factory, paymaster) = (d.allowances, d.escrow, d.holds, d.factory, d.paymaster);

        vm.startPrank(admin);
        escrow.grantRole(escrow.QUOTER_ROLE(), quoter);
        escrow.grantRole(escrow.FULFILLER_ROLE(), fulfiller);
        holds.grantRole(holds.SETTLER_ROLE(), settler);
        vm.stopPrank();

        vm.prank(MASTER_MINTER);
        TUSD8.configureMinter(address(this), 1_000_000 * USD);
        vm.deal(address(this), 10 ether);
        paymaster.deposit{value: 1 ether}();
    }

    function _deal(address to, uint256 amount) internal {
        TUSD8.mint(to, amount);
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
            recipientHash: keccak256("meter 45067890123"),
            billHash: keccak256("ikeja-electric prepaid"),
            linkId: bytes32(0),
            salt: ++salt
        });
    }

    function _payCalls(address account, Order memory o) internal view returns (bytes memory) {
        Execution[] memory calls = new Execution[](2);
        calls[0] = Execution(address(TUSD8), 0, abi.encodeCall(IERC20.approve, (address(escrow), o.amount)));
        calls[1] = Execution(
            address(escrow), 0, abi.encodeCall(escrow.fundBySender, (o, _sign(quoterPk, escrow.hashOrder(o))))
        );
        account; // the account is the caller of every call in the batch
        return abi.encodeCall(IERC7821.execute, (BATCH, ERC7579Utils.encodeBatch(calls)));
    }

    function _op(address sender, uint256 nonce, bytes memory initCode, bytes memory callData)
        internal
        view
        returns (PackedUserOperation memory op)
    {
        op.sender = sender;
        op.nonce = nonce;
        op.initCode = initCode;
        op.callData = callData;
        op.accountGasLimits = bytes32(uint256(2_500_000) << 128 | uint256(600_000));
        op.preVerificationGas = 100_000;
        op.gasFees = bytes32(uint256(1 gwei) << 128 | uint256(2 gwei));
        uint48 validUntil = uint48(vm.getBlockTimestamp() + 5 minutes);
        bytes memory head = abi.encodePacked(address(paymaster), uint128(300_000), uint128(0), uint48(0), validUntil);
        op.paymasterAndData = abi.encodePacked(head, new bytes(65));
        op.paymasterAndData = abi.encodePacked(head, _sign(sponsorPk, paymaster.sponsorHash(op, 0, validUntil)));
        op.signature = Passkeys.sign(passkeyPk, EP.getUserOpHash(op));
    }

    function _handle(PackedUserOperation memory op) internal {
        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = op;
        vm.prank(bundler, bundler);
        EP.handleOps(ops, bundler);
    }

    // ------------------------------------------------------------------ tests

    /// @dev The first operation creates the account and pays a bill in one go; the second runs without initCode.
    /// Gas is paid by the paymaster: the account holds no coin at all.
    function test_userOps_createAndPay_thenPayAgain_sponsored() public {
        address sender = factory.getAddress(qx, qy, 0);
        _deal(sender, 100 * USD);
        assertEq(sender.code.length, 0);
        assertEq(sender.balance, 0);

        Order memory first = _order(sender, uint128(25 * USD));
        bytes memory initCode = abi.encodePacked(address(factory), abi.encodeCall(factory.createAccount, (qx, qy, 0)));
        uint256 depositBefore = EP.balanceOf(address(paymaster));
        _handle(_op(sender, EP.getNonce(sender, 0), initCode, _payCalls(sender, first)));
        assertGt(sender.code.length, 0);
        assertEq(escrow.heldOf(sender), 25 * USD);
        assertLt(EP.balanceOf(address(paymaster)), depositBefore);

        Order memory second = _order(sender, uint128(15 * USD));
        _handle(_op(sender, EP.getNonce(sender, 0), "", _payCalls(sender, second)));
        assertEq(escrow.heldOf(sender), 40 * USD);
        assertEq(TUSD8.balanceOf(sender), 60 * USD);
        assertEq(TUSD8.balanceOf(address(escrow)), escrow.totalHeld());
    }

    /// @dev tUSD8's permit accepts the passkey account's ERC-7739 signature.
    function test_tusd8Permit_withPasskey() public {
        BillAccount account = factory.createAccount(qx, qy, 1);
        address spender = makeAddr("spender");
        uint256 deadline = vm.getBlockTimestamp() + 1 hours;
        bytes32 contents = keccak256(
            abi.encode(
                keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                address(account),
                spender,
                77 * USD,
                TUSD8.nonces(address(account)),
                deadline
            )
        );
        bytes memory sig = Passkeys.signTypedData(
            passkeyPk,
            address(account),
            TUSD8.DOMAIN_SEPARATOR(),
            contents,
            "Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"
        );
        TUSD8.permit(address(account), spender, 77 * USD, deadline, sig);
        assertEq(TUSD8.allowance(address(account), spender), 77 * USD);
    }

    /// @dev A pay link paid by a passkey account with a tUSD8 ReceiveWithAuthorization (ERC-1271 through ERC-7739).
    function test_payLink_receiveWithAuthorization_fromPasskeyAccount() public {
        BillAccount account = factory.createAccount(qx, qy, 2);
        _deal(address(account), 50 * USD);
        Order memory o = _order(address(0), uint128(30 * USD));
        bytes32 orderId = escrow.hashOrder(o);
        bytes32 contents = keccak256(
            abi.encode(
                keccak256(
                    "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
                ),
                address(account),
                address(escrow),
                uint256(o.amount),
                uint256(0),
                uint256(o.payBy),
                orderId
            )
        );
        bytes memory auth = Passkeys.signTypedData(
            passkeyPk,
            address(account),
            TUSD8.DOMAIN_SEPARATOR(),
            contents,
            "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
        );
        escrow.fundWithAuthorization(o, _sign(quoterPk, orderId), address(account), auth);
        assertEq(escrow.heldOf(address(account)), 30 * USD);

        vm.prank(fulfiller);
        escrow.release(orderId, keccak256("token"));
        assertEq(TUSD8.balanceOf(settlement), 30 * USD);
    }

    /// @dev A card purchase on real tUSD8: the grant and approval in one account batch, the hold signed by the card
    /// key, part charged, the rest dropped by the issuer.
    function test_cardHold_partCharge_restBack() public {
        BillAccount account = factory.createAccount(qx, qy, 3);
        _deal(address(account), 200 * USD);
        Allowances.Allowance memory a;
        a.account = address(account);
        a.cardKey = vm.addr(cardKeyPk);
        a.capPerPeriod = uint128(150 * USD);
        a.maxPerSpend = uint128(100 * USD);
        a.lifetimeCap = uint128(1_000 * USD);
        a.period = 1 days;
        a.start = uint48(vm.getBlockTimestamp());
        a.end = uint48(vm.getBlockTimestamp() + 365 days);
        a.shopKinds = 1 << 5;
        Execution[] memory calls = new Execution[](2);
        calls[0] = Execution(address(allowances), 0, abi.encodeCall(allowances.approve, (a)));
        calls[1] = Execution(address(TUSD8), 0, abi.encodeCall(IERC20.approve, (address(allowances), 1_000 * USD)));
        vm.prank(address(EP));
        account.execute(BATCH, ERC7579Utils.encodeBatch(calls));
        bytes32 card = allowances.hashAllowance(a);

        bytes32 holdId = keccak256("lithic-token-1");
        uint48 expiresAt = uint48(vm.getBlockTimestamp() + 8 days);
        uint256 deadline = vm.getBlockTimestamp() + 30;
        bytes memory sig = _sign(
            cardKeyPk, allowances.hashHold(card, holdId, uint128(50 * USD), uint128(50 * USD), 5, expiresAt, deadline)
        );
        uint256 g = gasleft();
        allowances.holdWithSig(card, holdId, uint128(50 * USD), uint128(50 * USD), 5, expiresAt, deadline, sig);
        emit log_named_uint("holdWithSig gas on real tUSD8", g - gasleft());
        assertEq(holds.heldOf(address(account)), 50 * USD);

        vm.startPrank(settler);
        holds.capture(holdId, uint128(42 * USD), keccak256("settle-1"));
        holds.release(holdId, uint128(8 * USD), CardHolds.ReturnReason.IssuerDropped, keccak256("drop-1"));
        vm.stopPrank();
        assertEq(TUSD8.balanceOf(settlement), 42 * USD);
        assertEq(TUSD8.balanceOf(address(account)), 158 * USD);
        assertEq(TUSD8.balanceOf(address(holds)), 0);
    }

    /// @dev The bundler estimates the lowest gas at which a call succeeds. The batch must then do exactly what it
    /// does with plenty of gas: nothing in it swallows a failure, so with less gas it reverts whole.
    function test_lowestGas_batchIsAllOrNothing() public {
        BillAccount account = factory.createAccount(qx, qy, 4);
        _deal(address(account), 100 * USD);
        Order memory o = _order(address(account), uint128(20 * USD));
        bytes memory data = _payCalls(address(account), o);

        uint256 lo = 21_000;
        uint256 hi = 1_000_000;
        while (lo < hi) {
            uint256 mid = (lo + hi) / 2;
            uint256 snap = vm.snapshotState();
            vm.prank(address(EP));
            (bool ok,) = address(account).call{gas: mid}(data);
            bool held = escrow.heldOf(address(account)) == 20 * USD;
            uint256 allowanceLeft = TUSD8.allowance(address(account), address(escrow));
            vm.revertToState(snap);
            if (ok) {
                assertTrue(held, "succeeded without paying the bill");
                hi = mid;
            } else {
                assertFalse(held, "failed but the bill was paid");
                assertEq(allowanceLeft, 0, "failed but left an approval behind");
                lo = mid + 1;
            }
        }
        emit log_named_uint("lowest gas for approve + fundBySender batch", lo);
        vm.prank(address(EP));
        (bool done,) = address(account).call{gas: lo}(data);
        assertTrue(done);
        assertEq(escrow.heldOf(address(account)), 20 * USD);
    }

    /// @dev The deployed bytecode of every contract uses no opcode Aevum lacks (checked again on the real deploy).
    // ------------------------------------------------------------------ invoices (S06b)

    string internal constant INVOICE_TYPE =
        "Invoice(address issuer,uint128 amount,bytes32 contentHash,uint48 issuedAt,uint48 dueAt,bytes32 replaces,uint64 epoch,bytes32 salt)";

    function _invoiceFor(Invoices inv_, address issuer, uint128 amount)
        internal
        returns (Invoices.Invoice memory inv, bytes memory sig)
    {
        inv = Invoices.Invoice({
            issuer: issuer,
            amount: amount,
            contentHash: keccak256("{\"v\":1}"),
            issuedAt: uint48(vm.getBlockTimestamp()),
            dueAt: uint48(vm.getBlockTimestamp() + 14 days),
            replaces: bytes32(0),
            epoch: inv_.epochOf(issuer),
            salt: bytes32(++salt)
        });
        bytes32 structHash = keccak256(
            abi.encode(
                inv_.INVOICE_TYPEHASH(),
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
        sig = Passkeys.signTypedData(passkeyPk, issuer, inv_.DOMAIN_SEPARATOR(), structHash, INVOICE_TYPE);
    }

    /// @dev A wallet pays a passkey account's invoice with real tUSD8's ReceiveWithAuthorization, once.
    function test_invoice_paidFromWallet_onRealTusd8_once() public {
        Invoices invoices = new Invoices(TUSD8);
        BillAccount bisi = factory.createAccount(qx, qy, 10);
        (Invoices.Invoice memory inv, bytes memory sig) = _invoiceFor(invoices, address(bisi), uint128(5 * USD / 100));
        (address jonas, uint256 jonasPk) = makeAddrAndKey("jonas");
        _deal(jonas, USD);
        bytes32 id = invoices.idOf(inv);
        uint256 before = vm.getBlockTimestamp() + 10 minutes;
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                TUSD8.DOMAIN_SEPARATOR(),
                keccak256(
                    abi.encode(
                        keccak256(
                            "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
                        ),
                        jonas,
                        address(invoices),
                        uint256(inv.amount),
                        uint256(0),
                        before,
                        id
                    )
                )
            )
        );
        bytes memory auth = _sign(jonasPk, digest);
        invoices.payWithAuthorization(inv, sig, jonas, before, auth);
        assertEq(TUSD8.balanceOf(address(bisi)), 5 * USD / 100);
        assertEq(TUSD8.balanceOf(address(invoices)), 0);
        vm.expectRevert();
        invoices.payWithAuthorization(inv, sig, jonas, before, auth);
    }

    /// @dev A passkey account pays a passkey account's invoice in one sponsored operation (approve + pay): two P-256
    /// checks (the payer's operation and the issuer's invoice) inside the paymaster's cost cap.
    function test_invoice_paidWithFaceId_sponsored_withinTheCap() public {
        Invoices invoices = new Invoices(TUSD8);
        BillAccount bisi = factory.createAccount(qx, qy, 11);
        (Invoices.Invoice memory inv, bytes memory sig) = _invoiceFor(invoices, address(bisi), uint128(3 * USD / 100));
        address sender = factory.getAddress(qx, qy, 12);
        _deal(sender, USD);
        Execution[] memory calls = new Execution[](2);
        calls[0] = Execution(address(TUSD8), 0, abi.encodeCall(IERC20.approve, (address(invoices), inv.amount)));
        calls[1] = Execution(address(invoices), 0, abi.encodeCall(invoices.pay, (inv, sig)));
        bytes memory callData = abi.encodeCall(IERC7821.execute, (BATCH, ERC7579Utils.encodeBatch(calls)));
        bytes memory initCode = abi.encodePacked(address(factory), abi.encodeCall(factory.createAccount, (qx, qy, 12)));
        uint256 depositBefore = EP.balanceOf(address(paymaster));
        _handle(_op(sender, EP.getNonce(sender, 0), initCode, callData));
        uint256 cost = depositBefore - EP.balanceOf(address(paymaster));
        emit log_named_uint("sponsored cost (wei, at 2 gwei)", cost);
        assertEq(TUSD8.balanceOf(address(bisi)), 3 * USD / 100);
        assertEq(invoices.paidBy(invoices.idOf(inv)), sender);
        assertLt(cost, paymaster.MAX_COST_PER_OP());
    }

    function test_deployedCode_isShanghai() public view {
        address[6] memory all = [
            address(allowances),
            address(escrow),
            address(holds),
            address(factory),
            address(factory.IMPLEMENTATION()),
            address(paymaster)
        ];
        for (uint256 i; i < all.length; ++i) {
            bytes memory code = all[i].code;
            assertGt(code.length, 0);
            uint256 meta = (uint256(uint8(code[code.length - 2])) << 8 | uint8(code[code.length - 1])) + 2;
            uint256 end = meta < code.length ? code.length - meta : code.length;
            for (uint256 j; j < end; ++j) {
                uint8 op = uint8(code[j]);
                assertTrue(op != 0x49 && op != 0x4a && op != 0x5c && op != 0x5d && op != 0x5e, "Cancun-only opcode");
                if (op >= 0x60 && op <= 0x7f) j += op - 0x5f;
            }
        }
    }
}
