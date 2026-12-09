// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";

/// @dev Builds real WebAuthn assertions in tests: the same clientDataJSON and authenticatorData a browser makes, signed
/// with Foundry's P-256 cheatcode, in the format `BillAccount` reads (`qx ‖ qy ‖ WebAuthnAuth`).
library Passkeys {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 internal constant N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551;
    /// @dev Flags: user present (0x01) and user verified (0x04).
    bytes1 internal constant UP_UV = 0x05;

    function publicKey(uint256 pk) internal pure returns (bytes32 qx, bytes32 qy) {
        (uint256 x, uint256 y) = vm.publicKeyP256(pk);
        return (bytes32(x), bytes32(y));
    }

    function sign(uint256 pk, bytes32 hash) internal pure returns (bytes memory) {
        return signWithFlags(pk, hash, UP_UV);
    }

    function signWithFlags(uint256 pk, bytes32 hash, bytes1 flags) internal pure returns (bytes memory) {
        (bytes32 qx, bytes32 qy) = publicKey(pk);
        string memory json = string.concat(
            '{"type":"webauthn.get","challenge":"',
            Base64.encodeURL(abi.encodePacked(hash)),
            '","origin":"https://uchipay.xyz","crossOrigin":false}'
        );
        bytes memory authData = abi.encodePacked(sha256("uchipay.xyz"), flags, bytes4(0));
        bytes32 digest = sha256(abi.encodePacked(authData, sha256(bytes(json))));
        (bytes32 r, bytes32 s) = vm.signP256(pk, digest);
        if (uint256(s) > N / 2) s = bytes32(N - uint256(s));
        // challengeIndex 23 (`"challenge":"`), typeIndex 1 (`"type":"webauthn.get"`).
        return abi.encodePacked(qx, qy, abi.encode(r, s, uint256(23), uint256(1), authData, json));
    }

    /// @dev An ERC-7739 nested typed-data signature: what the account accepts through ERC-1271 for an app's EIP-712
    /// message (`appSeparator` the app's domain, `contentsHash` the message's struct hash, `contentsType` its type).
    function signTypedData(
        uint256 pk,
        address account,
        bytes32 appSeparator,
        bytes32 contentsHash,
        string memory contentsType
    ) internal view returns (bytes memory) {
        string memory contentsName = _nameOf(contentsType);
        bytes32 typehash = keccak256(
            abi.encodePacked(
                "TypedDataSign(",
                contentsName,
                " contents,string name,string version,uint256 chainId,address verifyingContract,bytes32 salt)",
                contentsType
            )
        );
        bytes memory domainBytes =
            abi.encode(keccak256("Uchi Account"), keccak256("1"), block.chainid, account, bytes32(0));
        bytes32 structHash = keccak256(abi.encodePacked(typehash, contentsHash, domainBytes));
        bytes32 hash = keccak256(abi.encodePacked("\x19\x01", appSeparator, structHash));
        return
            abi.encodePacked(
                sign(pk, hash), appSeparator, contentsHash, contentsType, uint16(bytes(contentsType).length)
            );
    }

    function _nameOf(string memory contentsType) private pure returns (string memory) {
        bytes memory b = bytes(contentsType);
        uint256 i;
        while (b[i] != "(") ++i;
        bytes memory name = new bytes(i);
        for (uint256 j; j < i; ++j) {
            name[j] = b[j];
        }
        return string(name);
    }
}
