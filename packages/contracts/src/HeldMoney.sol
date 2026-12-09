// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {
    AccessControlDefaultAdminRules
} from "@openzeppelin/contracts/access/extensions/AccessControlDefaultAdminRules.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title HeldMoney
/// @notice The rules both of Uchi's escrows share. Money held here can go only back to the person it came from or
/// on to one settlement address fixed at deploy. Refunds after a charge come in only from one reserve address, also
/// fixed at deploy, and go only to the person. A pause never blocks money going back, and the limits can be set only
/// inside ceilings fixed at deploy. No role can move held money anywhere else.
abstract contract HeldMoney is AccessControlDefaultAdminRules, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Pauses new money in and money out to settlement. Only the admin unpauses.
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    /// @notice The admin role can be handed over only after this delay.
    uint48 public constant ADMIN_TRANSFER_DELAY = 1 days;

    /// @notice The only token held (tUSD8 on Aevum).
    IERC20 public immutable TOKEN;
    /// @notice Where delivered and charged money goes. Fixed for the life of the contract.
    address public immutable SETTLEMENT;
    /// @notice Where refunds after a delivery or a charge are paid from. It approves this contract for what it allows.
    address public immutable RESERVE;

    /// @notice Ceilings the admin's limits can never pass.
    uint256 public immutable MAX_ITEM_CEILING;
    uint256 public immutable MAX_HELD_PER_ACCOUNT_CEILING;
    uint256 public immutable MAX_HELD_TOTAL_CEILING;
    uint256 public immutable MAX_SETTLED_PER_DAY_CEILING;

    /// @notice The limits in force. Each is at most its ceiling.
    struct Limits {
        uint128 maxItem;
        uint128 maxHeldPerAccount;
        uint128 maxHeldTotal;
        uint128 maxSettledPerDay;
    }

    Limits public limits;

    /// @notice Everything held right now, and what each person has held right now.
    uint256 public totalHeld;
    mapping(address account => uint256) public heldOf;
    /// @notice Money sent to settlement on each UTC day (day number = timestamp / 1 days).
    mapping(uint256 day => uint256) public settledOn;

    bool public intakePaused;
    bool public settlePaused;

    event LimitsSet(uint256 maxItem, uint256 maxHeldPerAccount, uint256 maxHeldTotal, uint256 maxSettledPerDay);
    event IntakePaused(bool paused, address by);
    event SettlePaused(bool paused, address by);
    event ExcessSwept(address to, uint256 amount);

    error ZeroAddress();
    error LimitAboveCeiling(uint256 limit, uint256 ceiling);
    error ZeroAmount();
    error IntakeIsPaused();
    error SettleIsPaused();
    error OverItemLimit(uint256 amount, uint256 max);
    error OverHeldLimit(address account, uint256 heldNow, uint256 amount, uint256 max);
    error OverTotalLimit(uint256 totalHeldNow, uint256 amount, uint256 max);
    error OverDailySettle(uint256 day, uint256 settledToday, uint256 amount, uint256 max);
    error TokenCollectionFailed(uint256 expected, uint256 received);

    struct Setup {
        IERC20 token;
        address settlement;
        address reserve;
        address admin;
        uint256 maxItemCeiling;
        uint256 maxHeldPerAccountCeiling;
        uint256 maxHeldTotalCeiling;
        uint256 maxSettledPerDayCeiling;
        Limits limits;
    }

    constructor(Setup memory s) AccessControlDefaultAdminRules(ADMIN_TRANSFER_DELAY, s.admin) {
        if (address(s.token) == address(0) || s.settlement == address(0) || s.reserve == address(0)) {
            revert ZeroAddress();
        }
        TOKEN = s.token;
        SETTLEMENT = s.settlement;
        RESERVE = s.reserve;
        MAX_ITEM_CEILING = s.maxItemCeiling;
        MAX_HELD_PER_ACCOUNT_CEILING = s.maxHeldPerAccountCeiling;
        MAX_HELD_TOTAL_CEILING = s.maxHeldTotalCeiling;
        MAX_SETTLED_PER_DAY_CEILING = s.maxSettledPerDayCeiling;
        _setLimits(s.limits);
    }

    // ------------------------------------------------------------------ admin

    /// @notice Sets the limits, each inside its ceiling.
    function setLimits(Limits calldata l) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setLimits(l);
    }

    function pauseIntake() external onlyRole(PAUSER_ROLE) {
        intakePaused = true;
        emit IntakePaused(true, msg.sender);
    }

    function unpauseIntake() external onlyRole(DEFAULT_ADMIN_ROLE) {
        intakePaused = false;
        emit IntakePaused(false, msg.sender);
    }

    function pauseSettle() external onlyRole(PAUSER_ROLE) {
        settlePaused = true;
        emit SettlePaused(true, msg.sender);
    }

    function unpauseSettle() external onlyRole(DEFAULT_ADMIN_ROLE) {
        settlePaused = false;
        emit SettlePaused(false, msg.sender);
    }

    /// @notice Moves tokens sent here by mistake. Only what is above the money held can move.
    function sweepExcess(address to) external nonReentrant onlyRole(DEFAULT_ADMIN_ROLE) {
        if (to == address(0)) revert ZeroAddress();
        uint256 balance = TOKEN.balanceOf(address(this));
        uint256 excess = balance > totalHeld ? balance - totalHeld : 0;
        if (excess == 0) revert ZeroAmount();
        TOKEN.safeTransfer(to, excess);
        emit ExcessSwept(to, excess);
    }

    // ------------------------------------------------------------------ the only ways money moves

    /// @dev Counts `amount` as money held for `owner`, after checking the intake pause and every limit. The caller
    /// then collects exactly that amount (`_pullExact`, or a token authorization checked the same way).
    function _countIn(address owner, uint256 amount) internal {
        if (amount == 0) revert ZeroAmount();
        if (intakePaused) revert IntakeIsPaused();
        Limits memory l = limits;
        if (amount > l.maxItem) revert OverItemLimit(amount, l.maxItem);
        uint256 heldNow = heldOf[owner];
        if (heldNow + amount > l.maxHeldPerAccount) {
            revert OverHeldLimit(owner, heldNow, amount, l.maxHeldPerAccount);
        }
        if (totalHeld + amount > l.maxHeldTotal) revert OverTotalLimit(totalHeld, amount, l.maxHeldTotal);
        heldOf[owner] = heldNow + amount;
        totalHeld += amount;
    }

    /// @dev Pulls exactly `amount` from `from` (which approved this contract) and checks what actually arrived.
    function _pullExact(address from, uint256 amount) internal {
        uint256 before = TOKEN.balanceOf(address(this));
        TOKEN.safeTransferFrom(from, address(this), amount);
        _checkReceived(before, amount);
    }

    function _checkReceived(uint256 before, uint256 amount) internal view {
        uint256 received = TOKEN.balanceOf(address(this)) - before;
        if (received != amount) revert TokenCollectionFailed(amount, received);
    }

    /// @dev Sends `amount` held for `owner` on to the settlement address. Checks the settle pause and the daily cap.
    function _settle(address owner, uint256 amount) internal {
        if (settlePaused) revert SettleIsPaused();
        uint256 day = block.timestamp / 1 days;
        uint256 settledToday = settledOn[day];
        uint256 max = limits.maxSettledPerDay;
        if (settledToday + amount > max) revert OverDailySettle(day, settledToday, amount, max);
        settledOn[day] = settledToday + amount;
        heldOf[owner] -= amount;
        totalHeld -= amount;
        TOKEN.safeTransfer(SETTLEMENT, amount);
    }

    /// @dev Gives `amount` held for `owner` back to them. Never paused.
    function _giveBack(address owner, uint256 amount) internal {
        heldOf[owner] -= amount;
        totalHeld -= amount;
        TOKEN.safeTransfer(owner, amount);
    }

    /// @dev Pays `amount` from the reserve to `to` (a refund after the money was already settled).
    function _payFromReserve(address to, uint256 amount) internal {
        TOKEN.safeTransferFrom(RESERVE, to, amount);
    }

    function _setLimits(Limits memory l) private {
        if (l.maxItem > MAX_ITEM_CEILING) revert LimitAboveCeiling(l.maxItem, MAX_ITEM_CEILING);
        if (l.maxHeldPerAccount > MAX_HELD_PER_ACCOUNT_CEILING) {
            revert LimitAboveCeiling(l.maxHeldPerAccount, MAX_HELD_PER_ACCOUNT_CEILING);
        }
        if (l.maxHeldTotal > MAX_HELD_TOTAL_CEILING) revert LimitAboveCeiling(l.maxHeldTotal, MAX_HELD_TOTAL_CEILING);
        if (l.maxSettledPerDay > MAX_SETTLED_PER_DAY_CEILING) {
            revert LimitAboveCeiling(l.maxSettledPerDay, MAX_SETTLED_PER_DAY_CEILING);
        }
        limits = l;
        emit LimitsSet(l.maxItem, l.maxHeldPerAccount, l.maxHeldTotal, l.maxSettledPerDay);
    }
}
