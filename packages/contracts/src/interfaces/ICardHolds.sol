// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface ICardHolds {
    function hold(
        bytes32 holdId,
        address account,
        bytes32 allowanceId,
        uint128 amount,
        uint8 shopKind,
        uint48 expiresAt
    ) external;
}
