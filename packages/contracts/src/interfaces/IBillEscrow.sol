// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice One bill's terms. The quoter signs them as the quote; the payer commits to them by paying.
/// @dev `orderId` is the EIP-712 hash of this struct on the escrow's domain (this chain, this contract).
struct Order {
    /// @dev 0 lets anyone pay, once (a pay link); otherwise only this address.
    address payer;
    /// @dev Exact tUSD8 base units (6 decimals), fee included.
    uint128 amount;
    /// @dev Funding is refused from this moment (the quote's end).
    uint48 payBy;
    /// @dev Seconds after funding the biller has to deliver; then anyone can send the money back.
    uint32 deliverWindow;
    /// @dev keccak256 of the service, the meter or phone, and a per-person salt. Never the clear number.
    bytes32 recipientHash;
    /// @dev keccak256 of the recipient, the verified name, the plan, the naira amount and the quote id.
    bytes32 billHash;
    /// @dev The pay link this order belongs to, or 0. One live order per link.
    bytes32 linkId;
    uint256 salt;
}

interface IBillEscrow {
    function hashOrder(Order calldata o) external view returns (bytes32);

    function fundFromAllowance(Order calldata o, bytes calldata quoteSig, address account, bytes32 allowanceId)
        external
        returns (bytes32 orderId);
}
