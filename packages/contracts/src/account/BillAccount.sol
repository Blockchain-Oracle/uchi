// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Account} from "@openzeppelin/contracts/account/Account.sol";
import {ERC7821} from "@openzeppelin/contracts/account/extensions/draft-ERC7821.sol";
import {ERC4337Utils} from "@openzeppelin/contracts/account/utils/ERC4337Utils.sol";
import {IEntryPoint, PackedUserOperation} from "@openzeppelin/contracts/interfaces/IERC4337.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {P256} from "@openzeppelin/contracts/utils/cryptography/P256.sol";
import {WebAuthn} from "@openzeppelin/contracts/utils/cryptography/WebAuthn.sol";
import {ERC7739} from "@openzeppelin/contracts/utils/cryptography/signers/draft-ERC7739.sol";

/// @title BillAccount
/// @notice A person's Uchi account: a smart account signed by their passkeys (WebAuthn, P-256), run through the
/// EntryPoint v0.7 that Aevum's bundler serves. It holds their tUSD8, pays bills, grants allowances and backs their
/// card. More than one passkey can sign (a second phone, a laptop); it never drops below one.
/// @dev Deployed as a minimal clone by `BillAccountFactory`, which creates and initialises it in one call, so nobody
/// can initialise a clone first. The implementation itself can never be initialised.
///
/// A signature is `qx ‖ qy ‖ abi.encode(r, s, challengeIndex, typeIndex, authenticatorData, clientDataJSON)`: the
/// passkey's public key, then its WebAuthn assertion. The key must be one of the account's passkeys; the assertion's
/// challenge is the hash being signed, and user verification (biometrics or PIN) is required.
///
/// ERC-1271 goes through ERC-7739, so a signature made for this account can't be replayed on another account that
/// shares the passkey: tUSD8 permits and authorizations, and allowance grants, are signed as nested typed data.
contract BillAccount is Account, EIP712, ERC7739, ERC7821, Initializable {
    struct Passkey {
        bytes32 qx;
        bytes32 qy;
    }

    /// @notice The account's passkeys, by `keccak256(qx, qy)`.
    mapping(bytes32 keyId => Passkey) private _passkeys;
    /// @notice How many passkeys can sign.
    uint256 public passkeyCount;

    event PasskeyAdded(bytes32 indexed keyId, bytes32 qx, bytes32 qy);
    event PasskeyRemoved(bytes32 indexed keyId);

    error InvalidPasskey(bytes32 qx, bytes32 qy);
    error PasskeyExists(bytes32 keyId);
    error UnknownPasskey(bytes32 keyId);
    error LastPasskey();

    constructor() EIP712("Uchi Account", "1") {
        _disableInitializers();
    }

    /// @notice Sets the first passkey. Called once, by the factory, in the same call that creates the clone.
    function initialize(bytes32 qx, bytes32 qy) external initializer {
        _addPasskey(qx, qy);
    }

    // ------------------------------------------------------------------ passkeys

    /// @notice Adds a passkey (a new device). Only the account itself, through a signed operation.
    function addPasskey(bytes32 qx, bytes32 qy) external onlyEntryPointOrSelf {
        _addPasskey(qx, qy);
    }

    /// @notice Removes a passkey (a lost device). Never the last one.
    function removePasskey(bytes32 keyId) external onlyEntryPointOrSelf {
        if (_passkeys[keyId].qx == bytes32(0)) revert UnknownPasskey(keyId);
        if (passkeyCount == 1) revert LastPasskey();
        delete _passkeys[keyId];
        unchecked {
            passkeyCount -= 1;
        }
        emit PasskeyRemoved(keyId);
    }

    /// @notice The public key of a passkey, or zeros if it isn't one of this account's.
    function passkey(bytes32 keyId) external view returns (bytes32 qx, bytes32 qy) {
        Passkey storage p = _passkeys[keyId];
        return (p.qx, p.qy);
    }

    /// @notice Whether a public key can sign for this account.
    function isPasskey(bytes32 qx, bytes32 qy) public view returns (bool) {
        return _passkeys[keyIdOf(qx, qy)].qx != bytes32(0);
    }

    function keyIdOf(bytes32 qx, bytes32 qy) public pure returns (bytes32) {
        return keccak256(abi.encode(qx, qy));
    }

    // ------------------------------------------------------------------ ERC-4337

    /// @notice Aevum's bundler serves EntryPoint v0.7.
    function entryPoint() public pure override returns (IEntryPoint) {
        return ERC4337Utils.ENTRYPOINT_V07;
    }

    // ------------------------------------------------------------------ internals

    /// @dev A failed check costs what a valid assertion costs: the bundler estimates gas with a stub signature (one of
    /// the account's keys over a placeholder challenge), which fails before the P-256 math, and the estimate must
    /// still cover the real assertion signed afterwards.
    function _validateUserOp(PackedUserOperation calldata userOp, bytes32 userOpHash, bytes calldata signature)
        internal
        override
        returns (uint256 validationData)
    {
        validationData = super._validateUserOp(userOp, userOpHash, signature);
        if (validationData == ERC4337Utils.SIG_VALIDATION_FAILED) _spendLikeVerify(signature);
    }

    function _spendLikeVerify(bytes calldata signature) private view {
        if (signature.length < 0x40) return;
        (bool ok, WebAuthn.WebAuthnAuth calldata auth) = WebAuthn.tryDecodeAuth(signature[0x40:]);
        if (!ok) return;
        bytes32 digest = sha256(abi.encodePacked(auth.authenticatorData, sha256(bytes(auth.clientDataJSON))));
        P256.verify(digest, auth.r, auth.s, bytes32(signature[0x00:0x20]), bytes32(signature[0x20:0x40]));
    }

    function _addPasskey(bytes32 qx, bytes32 qy) private {
        // (0, y) is a valid P-256 point for one y, but a stored key is marked by qx != 0: refuse it.
        if (qx == bytes32(0) || !P256.isValidPublicKey(qx, qy)) revert InvalidPasskey(qx, qy);
        bytes32 keyId = keyIdOf(qx, qy);
        if (_passkeys[keyId].qx != bytes32(0)) revert PasskeyExists(keyId);
        _passkeys[keyId] = Passkey(qx, qy);
        passkeyCount += 1;
        emit PasskeyAdded(keyId, qx, qy);
    }

    /// @dev `qx ‖ qy ‖ WebAuthnAuth`. Unknown keys, malformed assertions and failed checks all return false.
    function _rawSignatureValidation(bytes32 hash, bytes calldata signature) internal view override returns (bool) {
        if (signature.length < 0x40) return false;
        bytes32 qx = bytes32(signature[0x00:0x20]);
        bytes32 qy = bytes32(signature[0x20:0x40]);
        if (!isPasskey(qx, qy)) return false;
        (bool ok, WebAuthn.WebAuthnAuth calldata auth) = WebAuthn.tryDecodeAuth(signature[0x40:]);
        if (!ok) return false;
        return WebAuthn.verify(abi.encodePacked(hash), auth, qx, qy, true);
    }

    /// @dev Batches run from the EntryPoint (a signed operation) or from the account itself.
    function _erc7821AuthorizedExecutor(address caller, bytes32 mode, bytes calldata executionData)
        internal
        view
        override
        returns (bool)
    {
        return caller == address(entryPoint()) || super._erc7821AuthorizedExecutor(caller, mode, executionData);
    }
}
