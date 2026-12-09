// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface IAllowances {
    /// @notice Gives back to an allowance's period budget money that came back to the account. Called only by the
    /// bill escrow and the card holds contract. Never reverts for a known escrow: a refund must always go through.
    function credit(bytes32 ref, uint256 amount) external;

    function accountOf(bytes32 allowanceId) external view returns (address);
}
