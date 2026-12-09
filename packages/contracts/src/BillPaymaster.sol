// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {PaymasterSigner} from "@openzeppelin/contracts/account/paymaster/extensions/PaymasterSigner.sol";
import {ERC4337Utils, PackedUserOperation} from "@openzeppelin/contracts/account/utils/ERC4337Utils.sol";
import {IEntryPoint} from "@openzeppelin/contracts/interfaces/IERC4337.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";

/// @title BillPaymaster
/// @notice Pays the gas for Uchi accounts, so a person never needs the chain's coin. It pays for an operation only
/// if Uchi's server signed it (the server decides what it sponsors and how often), within a time range, and never
/// more than `MAX_COST_PER_OP` for one operation.
/// @dev The signer and the cost cap are immutable: an unstaked paymaster can't read its own storage during
/// validation, so both live in code. Changing the signer means deploying a new paymaster.
/// `paymasterData` is `validAfter (6 bytes) ‖ validUntil (6 bytes) ‖ ECDSA signature`.
contract BillPaymaster is PaymasterSigner, Ownable2Step {
    /// @notice The key that signs sponsorships (Uchi's server).
    address public immutable SIGNER;
    /// @notice The most this paymaster lends to one operation, in wei.
    uint256 public immutable MAX_COST_PER_OP;

    error ZeroAddress();

    constructor(address signer_, address owner_, uint256 maxCostPerOp)
        EIP712("Uchi Paymaster", "1")
        Ownable(owner_)
    {
        if (signer_ == address(0)) revert ZeroAddress();
        SIGNER = signer_;
        MAX_COST_PER_OP = maxCostPerOp;
    }

    /// @notice Aevum's bundler serves EntryPoint v0.7.
    function entryPoint() public pure override returns (IEntryPoint) {
        return ERC4337Utils.ENTRYPOINT_V07;
    }

    /// @notice The hash the signer signs for an operation, for the server and for tests.
    function sponsorHash(PackedUserOperation calldata userOp, uint48 validAfter, uint48 validUntil)
        external
        view
        returns (bytes32)
    {
        return _signableUserOpHash(userOp, validAfter, validUntil);
    }

    // ------------------------------------------------------------------ the deposit

    /// @notice Adds to the paymaster's deposit at the EntryPoint (anyone may top it up).
    function deposit() external payable {
        _deposit(msg.value);
    }

    function withdraw(address payable to, uint256 amount) external onlyOwner {
        _withdraw(to, amount);
    }

    function addStake(uint32 unstakeDelaySec) external payable onlyOwner {
        _addStake(msg.value, unstakeDelaySec);
    }

    function unlockStake() external onlyOwner {
        _unlockStake();
    }

    function withdrawStake(address payable to) external onlyOwner {
        _withdrawStake(to);
    }

    // ------------------------------------------------------------------ internals

    function _validatePaymasterUserOp(PackedUserOperation calldata userOp, bytes32 userOpHash, uint256 maxCost)
        internal
        override
        returns (bytes memory context, uint256 validationData)
    {
        if (maxCost > MAX_COST_PER_OP) return (bytes(""), ERC4337Utils.SIG_VALIDATION_FAILED);
        return super._validatePaymasterUserOp(userOp, userOpHash, maxCost);
    }

    function _rawSignatureValidation(bytes32 hash, bytes calldata signature) internal view override returns (bool) {
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(hash, signature);
        return err == ECDSA.RecoverError.NoError && recovered == SIGNER;
    }
}
