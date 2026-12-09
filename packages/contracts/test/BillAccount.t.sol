// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Account as OZAccount} from "@openzeppelin/contracts/account/Account.sol";
import {ERC4337Utils} from "@openzeppelin/contracts/account/utils/ERC4337Utils.sol";
import {ERC7579Utils} from "@openzeppelin/contracts/account/utils/draft-ERC7579Utils.sol";
import {Execution} from "@openzeppelin/contracts/interfaces/draft-IERC7579.sol";
import {PackedUserOperation} from "@openzeppelin/contracts/interfaces/IERC4337.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {Allowances} from "../src/Allowances.sol";
import {BillEscrow} from "../src/BillEscrow.sol";
import {BillPaymaster} from "../src/BillPaymaster.sol";
import {BillAccount} from "../src/account/BillAccount.sol";
import {BillAccountFactory} from "../src/account/BillAccountFactory.sol";
import {Order} from "../src/interfaces/IBillEscrow.sol";
import {Base} from "./Base.t.sol";
import {Passkeys} from "./utils/Passkeys.sol";

contract BillAccountTest is Base {
    address internal constant EP = 0x0000000071727De22E5E9d8BAf0edAc6f37da032;
    bytes32 internal constant BATCH = bytes32(uint256(0x01) << 248);
    string internal constant RECEIVE_TYPE =
        "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)";

    uint256 internal pk1 = 0xA11CE;
    uint256 internal pk2 = 0xB0B;
    bytes32 internal qx;
    bytes32 internal qy;
    BillAccount internal account;

    function setUp() public override {
        super.setUp();
        (qx, qy) = Passkeys.publicKey(pk1);
        account = factory.createAccount(qx, qy, 0);
        usd.mint(address(account), 500 * USD);
    }

    function _userOp(bytes memory callData) internal view returns (PackedUserOperation memory op) {
        op.sender = address(account);
        op.callData = callData;
        op.accountGasLimits = bytes32(uint256(2_000_000) << 128 | uint256(1_000_000));
        op.preVerificationGas = 100_000;
        op.gasFees = bytes32(uint256(1 gwei) << 128 | uint256(2 gwei));
    }

    function _validate(PackedUserOperation memory op, bytes32 hash) internal returns (uint256) {
        vm.prank(EP);
        return account.validateUserOp(op, hash, 0);
    }

    function _batch(Execution[] memory calls) internal {
        vm.prank(EP);
        account.execute(BATCH, ERC7579Utils.encodeBatch(calls));
    }

    // ------------------------------------------------------------------ factory

    function test_factory_deterministic_andIdempotent() public {
        assertEq(factory.getAddress(qx, qy, 0), address(account));
        assertEq(address(factory.createAccount(qx, qy, 0)), address(account));
        assertTrue(account.isPasskey(qx, qy));
        assertEq(account.passkeyCount(), 1);
        assertTrue(factory.getAddress(qx, qy, 1) != address(account));
    }

    function test_noOneCanInitialiseTwice_orTheImplementation() public {
        (bytes32 x2, bytes32 y2) = Passkeys.publicKey(pk2);
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        account.initialize(x2, y2);
        BillAccount impl = factory.IMPLEMENTATION();
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        impl.initialize(x2, y2);
    }

    function test_factory_refusesAnInvalidKey() public {
        vm.expectRevert(
            abi.encodeWithSelector(BillAccount.InvalidPasskey.selector, bytes32(uint256(1)), bytes32(uint256(2)))
        );
        factory.createAccount(bytes32(uint256(1)), bytes32(uint256(2)), 0);
    }

    // ------------------------------------------------------------------ validation

    function test_validateUserOp_passkey() public {
        bytes32 hash = keccak256("user op hash");
        PackedUserOperation memory op = _userOp("");
        op.signature = Passkeys.sign(pk1, hash);
        assertEq(_validate(op, hash), ERC4337Utils.SIG_VALIDATION_SUCCESS);

        op.signature = Passkeys.sign(pk1, keccak256("another op"));
        assertEq(_validate(op, hash), ERC4337Utils.SIG_VALIDATION_FAILED);

        op.signature = Passkeys.sign(pk2, hash); // a key this account doesn't have
        assertEq(_validate(op, hash), ERC4337Utils.SIG_VALIDATION_FAILED);

        op.signature = Passkeys.signWithFlags(pk1, hash, 0x01); // present but not verified (no biometrics or PIN)
        assertEq(_validate(op, hash), ERC4337Utils.SIG_VALIDATION_FAILED);

        op.signature = hex"1234";
        assertEq(_validate(op, hash), ERC4337Utils.SIG_VALIDATION_FAILED);

        vm.expectRevert(abi.encodeWithSelector(OZAccount.AccountUnauthorized.selector, address(this)));
        account.validateUserOp(op, hash, 0);
    }

    /// @dev Codex review #3: the bundler estimates gas with a stub signature (one of the account's keys over a
    /// placeholder challenge, or a key it doesn't have). Validation must cost about what the real assertion costs, or
    /// the estimate starves the real one. Each case is measured from the same cold state.
    function test_validationGas_stubCoversTheRealSignature() public {
        bytes32 hash = keccak256("user op hash");
        PackedUserOperation memory op = _userOp("");
        op.signature = Passkeys.sign(pk1, hash);
        uint256 real = _validationGas(op, hash);
        op.signature = Passkeys.sign(pk1, bytes32(0));
        uint256 stub = _validationGas(op, hash);
        op.signature = Passkeys.sign(pk2, bytes32(0));
        uint256 unknownKey = _validationGas(op, hash);
        emit log_named_uint("validation gas, real assertion", real);
        emit log_named_uint("validation gas, stub (own key, placeholder challenge)", stub);
        emit log_named_uint("validation gas, stub (unknown key)", unknownKey);
        // The UserOp builder adds 25% to the estimate; a stub may cost at most 5% less than the real thing.
        assertGe(stub * 105 / 100, real);
        assertGe(unknownKey * 105 / 100, real);
    }

    function _validationGas(PackedUserOperation memory op, bytes32 hash) internal returns (uint256 used) {
        uint256 snap = vm.snapshotState();
        vm.prank(EP);
        uint256 before = gasleft();
        account.validateUserOp(op, hash, 0);
        used = before - gasleft();
        vm.revertToState(snap);
    }

    // ------------------------------------------------------------------ passkeys

    /// @dev Codex review #2: (0, y) is on the curve for one y, but a stored key is marked by qx != 0.
    function test_addPasskey_refusesZeroX() public {
        bytes32 y = 0x66485c780e2f83d72433bd5d84a06bb6541c2af31dae871728bf856a174f93f4;
        vm.prank(EP);
        vm.expectRevert(abi.encodeWithSelector(BillAccount.InvalidPasskey.selector, bytes32(0), y));
        account.addPasskey(bytes32(0), y);
    }

    function test_addAndRemovePasskeys_neverTheLast() public {
        (bytes32 x2, bytes32 y2) = Passkeys.publicKey(pk2);
        vm.expectRevert(abi.encodeWithSelector(OZAccount.AccountUnauthorized.selector, address(this)));
        account.addPasskey(x2, y2);

        vm.prank(EP);
        account.addPasskey(x2, y2);
        assertEq(account.passkeyCount(), 2);
        bytes32 hash = keccak256("op");
        PackedUserOperation memory op = _userOp("");
        op.signature = Passkeys.sign(pk2, hash);
        assertEq(_validate(op, hash), ERC4337Utils.SIG_VALIDATION_SUCCESS);

        bytes32 id2 = account.keyIdOf(x2, y2);
        vm.prank(EP);
        vm.expectRevert(abi.encodeWithSelector(BillAccount.PasskeyExists.selector, id2));
        account.addPasskey(x2, y2);

        bytes32 id1 = account.keyIdOf(qx, qy);
        vm.prank(address(account));
        account.removePasskey(id1);
        op.signature = Passkeys.sign(pk1, hash);
        assertEq(_validate(op, hash), ERC4337Utils.SIG_VALIDATION_FAILED);

        bytes32 last = account.keyIdOf(x2, y2);
        vm.prank(EP);
        vm.expectRevert(BillAccount.LastPasskey.selector);
        account.removePasskey(last);
    }

    // ------------------------------------------------------------------ batches

    function test_batch_approveAndPayABill() public {
        Order memory o = _order(address(account), uint128(25 * USD), bytes32(0), 1);
        Execution[] memory calls = new Execution[](2);
        calls[0] = Execution(address(usd), 0, abi.encodeCall(usd.approve, (address(escrow), o.amount)));
        calls[1] = Execution(address(escrow), 0, abi.encodeCall(escrow.fundBySender, (o, _quote(o))));
        _batch(calls);
        assertEq(escrow.heldOf(address(account)), 25 * USD);
        _assertBooks();

        vm.expectRevert(abi.encodeWithSelector(OZAccount.AccountUnauthorized.selector, address(this)));
        account.execute(BATCH, ERC7579Utils.encodeBatch(calls));
    }

    function test_batch_isAllOrNothing() public {
        Order memory o = _order(address(account), uint128(25 * USD), bytes32(0), 2);
        Execution[] memory calls = new Execution[](2);
        calls[0] = Execution(address(usd), 0, abi.encodeCall(usd.approve, (address(escrow), o.amount)));
        calls[1] = Execution(address(escrow), 0, abi.encodeCall(escrow.fundBySender, (o, hex"00")));
        vm.prank(EP);
        vm.expectRevert();
        account.execute(BATCH, ERC7579Utils.encodeBatch(calls));
        assertEq(usd.allowance(address(account), address(escrow)), 0);
    }

    // ------------------------------------------------------------------ ERC-1271 through ERC-7739

    function _receiveAuthSig(BillAccount who, uint256 pk, Order memory o) internal view returns (bytes memory) {
        bytes32 contents =
            usd.receiveStructHash(address(who), address(escrow), o.amount, 0, o.payBy, escrow.hashOrder(o));
        return Passkeys.signTypedData(pk, address(who), usd.DOMAIN_SEPARATOR(), contents, RECEIVE_TYPE);
    }

    function test_payLink_paidByPasskeyAccount_withReceiveAuthorization() public {
        Order memory o = _order(address(0), uint128(30 * USD), keccak256("link"), 3);
        bytes memory auth = _receiveAuthSig(account, pk1, o);
        escrow.fundWithAuthorization(o, _quote(o), address(account), auth);
        assertEq(escrow.heldOf(address(account)), 30 * USD);
        assertEq(usd.balanceOf(address(account)), 470 * USD);
    }

    function test_1271_refusesARawSignature_andAnotherAccountsSignature() public {
        Order memory o = _order(address(0), uint128(30 * USD), bytes32(0), 4);
        bytes32 orderId = escrow.hashOrder(o);
        bytes memory q = _quote(o);

        // a passkey signature over the token's digest, without the account's own domain, is refused
        bytes memory raw =
            Passkeys.sign(pk1, usd.receiveDigest(address(account), address(escrow), o.amount, 0, o.payBy, orderId));
        vm.expectRevert("FiatTokenV2: invalid signature");
        escrow.fundWithAuthorization(o, q, address(account), raw);

        // a second account on the same passkey can't reuse the first account's signature
        BillAccount twin = factory.createAccount(qx, qy, 7);
        usd.mint(address(twin), 100 * USD);
        bytes memory forTwin = _receiveAuthSig(twin, pk1, o);
        vm.expectRevert("FiatTokenV2: invalid signature");
        escrow.fundWithAuthorization(o, q, address(account), forTwin);

        assertEq(
            account.isValidSignature(bytes32(0x7739773977397739773977397739773977397739773977397739773977397739), ""),
            bytes4(0x77390001)
        );
    }

    function test_allowanceGrant_signedWithPasskey() public {
        Allowances.Allowance memory a = _allowance(
            address(account), makeAddr("ai"), address(0), uint128(50 * USD), uint128(20 * USD), uint128(100 * USD)
        );
        bytes32 structHash = keccak256(
            abi.encode(
                allowances.ALLOWANCE_TYPEHASH(),
                a.account,
                a.spender,
                a.cardKey,
                a.capPerPeriod,
                a.maxPerSpend,
                a.lifetimeCap,
                a.period,
                a.start,
                a.end,
                a.billsRoot,
                a.shopKinds,
                a.salt
            )
        );
        (, string memory name, string memory version, uint256 chainId, address verifying,,) = allowances.eip712Domain();
        bytes32 appSeparator = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)),
                keccak256(bytes(version)),
                chainId,
                verifying
            )
        );
        bytes memory sig = Passkeys.signTypedData(
            pk1,
            address(account),
            appSeparator,
            structHash,
            "Allowance(address account,address spender,address cardKey,uint128 capPerPeriod,uint128 maxPerSpend,uint128 lifetimeCap,uint32 period,uint48 start,uint48 end,bytes32 billsRoot,uint256 shopKinds,uint256 salt)"
        );
        bytes32 id = allowances.approveWithSig(a, sig);
        assertEq(allowances.accountOf(id), address(account));
    }

    // ------------------------------------------------------------------ the paymaster

    function _sponsored(uint48 validAfter, uint48 validUntil, uint256 signerPk)
        internal
        view
        returns (PackedUserOperation memory op)
    {
        op = _userOp("");
        bytes memory head = abi.encodePacked(address(paymaster), uint128(300_000), uint128(0), validAfter, validUntil);
        op.paymasterAndData = abi.encodePacked(head, new bytes(65));
        bytes32 h = paymaster.sponsorHash(op, validAfter, validUntil);
        op.paymasterAndData = abi.encodePacked(head, _sign(signerPk, h));
    }

    function test_paymaster_paysOnlyWhatUchiSigned() public {
        uint48 validAfter = uint48(vm.getBlockTimestamp());
        uint48 validUntil = uint48(vm.getBlockTimestamp() + 5 minutes);
        PackedUserOperation memory op = _sponsored(validAfter, validUntil, paymasterSignerPk);
        vm.prank(EP);
        (, uint256 data) = paymaster.validatePaymasterUserOp(op, bytes32(0), 0.01 ether);
        assertEq(data, ERC4337Utils.packValidationData(true, validAfter, validUntil));

        (, uint256 strangerPk) = makeAddrAndKey("stranger");
        op = _sponsored(validAfter, validUntil, strangerPk);
        vm.prank(EP);
        (, data) = paymaster.validatePaymasterUserOp(op, bytes32(0), 0.01 ether);
        assertEq(data, ERC4337Utils.packValidationData(false, validAfter, validUntil));

        // too costly for one operation
        op = _sponsored(validAfter, validUntil, paymasterSignerPk);
        vm.prank(EP);
        (, data) = paymaster.validatePaymasterUserOp(op, bytes32(0), 0.05 ether + 1);
        assertEq(data, ERC4337Utils.SIG_VALIDATION_FAILED);

        vm.expectRevert();
        paymaster.validatePaymasterUserOp(op, bytes32(0), 0.01 ether);
    }

    function test_paymaster_ownerOnly() public {
        vm.expectRevert();
        paymaster.withdraw(payable(address(this)), 1);
        assertEq(paymaster.owner(), admin);
        assertEq(paymaster.SIGNER(), paymasterSigner);
        assertEq(address(paymaster.entryPoint()), EP);
        assertEq(address(account.entryPoint()), EP);
    }

    function test_paymaster_refusesZeroSigner() public {
        vm.expectRevert(BillPaymaster.ZeroAddress.selector);
        new BillPaymaster(address(0), admin, 1);
    }

    function test_factory_isAccountFactory() public view {
        assertTrue(address(factory.IMPLEMENTATION()).code.length > 0);
        assertEq(address(BillAccountFactory(address(factory)).IMPLEMENTATION()), address(factory.IMPLEMENTATION()));
    }

    function test_escrowMethods_recordPasskeyPayer() public {
        Order memory o = _order(address(0), uint128(10 * USD), bytes32(0), 9);
        escrow.fundWithAuthorization(o, _quote(o), address(account), _receiveAuthSig(account, pk1, o));
        (address payer,,, BillEscrow.Method m,,,,) = escrow.orders(escrow.hashOrder(o));
        assertEq(payer, address(account));
        assertEq(uint8(m), uint8(BillEscrow.Method.Authorization));
    }
}
