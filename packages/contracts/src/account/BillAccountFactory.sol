// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {BillAccount} from "./BillAccount.sol";

/// @title BillAccountFactory
/// @notice Makes Uchi accounts: one minimal clone per (first passkey, salt), at an address known before it exists, so
/// money can be sent to it first. Creating and initialising happen in one call, so nobody can take a clone over.
/// @dev Reads no storage of its own (the implementation is immutable), so an unstaked factory passes the bundler's
/// validation rules.
contract BillAccountFactory {
    BillAccount public immutable IMPLEMENTATION;

    event AccountCreated(address indexed account, bytes32 indexed keyId, uint256 salt);

    constructor() {
        IMPLEMENTATION = new BillAccount();
    }

    /// @notice Creates the account for a passkey, or returns it if it already exists.
    function createAccount(bytes32 qx, bytes32 qy, uint256 salt) external returns (BillAccount) {
        bytes32 s = _salt(qx, qy, salt);
        address predicted = Clones.predictDeterministicAddress(address(IMPLEMENTATION), s);
        if (predicted.code.length != 0) return BillAccount(payable(predicted));
        address account = Clones.cloneDeterministic(address(IMPLEMENTATION), s);
        BillAccount(payable(account)).initialize(qx, qy);
        emit AccountCreated(account, keccak256(abi.encode(qx, qy)), salt);
        return BillAccount(payable(account));
    }

    /// @notice The address `createAccount` gives for this passkey and salt.
    function getAddress(bytes32 qx, bytes32 qy, uint256 salt) external view returns (address) {
        return Clones.predictDeterministicAddress(address(IMPLEMENTATION), _salt(qx, qy, salt));
    }

    function _salt(bytes32 qx, bytes32 qy, uint256 salt) private pure returns (bytes32) {
        return keccak256(abi.encode(qx, qy, salt));
    }
}
