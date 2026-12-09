// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice The part of tUSD8 (Circle FiatToken v2.2) the escrow uses. The `bytes` form accepts ERC-1271 signatures.
interface IERC3009 {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        bytes memory signature
    ) external;
}
