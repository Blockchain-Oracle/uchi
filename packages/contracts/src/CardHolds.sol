// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {HeldMoney} from "./HeldMoney.sol";
import {IAllowances} from "./interfaces/IAllowances.sol";
import {ICardHolds} from "./interfaces/ICardHolds.sol";

/// @title CardHolds
/// @notice Holds the money for one card purchase until the shop charges it. A card has no balance: each purchase is
/// one hold made through `Allowances` from the person's own account, mined before the card issuer hears "approve".
/// The chain mirrors the issuer: what the issuer still holds pending stays held here, what it settled is captured
/// (in parts if the shop charges in parts), and what it drops comes back. From the hold's date anyone can send what
/// is left back to the person. A refund after a charge is paid from the reserve.
contract CardHolds is HeldMoney, ICardHolds {
    using SafeERC20 for IERC20;

    /// @notice Follows the issuer's notices: captures, returns, refunds after a charge, and what a card owes.
    bytes32 public constant SETTLER_ROLE = keccak256("SETTLER_ROLE");
    /// @notice Can only give money back (its own key lane).
    bytes32 public constant REFUNDER_ROLE = keccak256("REFUNDER_ROLE");

    enum Status {
        None,
        Open,
        Closed
    }

    /// @notice Why money held for a purchase came back (shown to the person).
    enum ReturnReason {
        Cancelled,
        IssuerDropped,
        NotApproved,
        Other
    }

    struct Hold {
        address account;
        uint48 createdAt;
        uint48 expiresAt;
        /// @dev Still held.
        uint128 held;
        /// @dev Sent to settlement so far.
        uint128 captured;
        /// @dev Given back to the account so far (not counting refunds after a charge).
        uint128 returned;
        /// @dev Paid back from the reserve after a charge, so far.
        uint128 refunded;
        bytes32 allowanceId;
        uint8 shopKind;
        Status status;
    }

    address public immutable ALLOWANCES;
    /// @notice Bounds on how long a hold may last before anyone can send it back.
    uint32 public immutable MIN_HOLD_LIFE;
    uint32 public immutable MAX_HOLD_LIFE;
    /// @notice After a hold was made, how long a charge can still be refunded from the reserve.
    uint32 public immutable REFUND_WINDOW;

    mapping(bytes32 holdId => Hold) public holds;
    /// @notice What each account owes after a shop charged past a hold, or charged with no approval. Kept per account,
    /// so changing a card's limit (a new allowance) can't leave it behind. The account's cards hold nothing new until
    /// it is 0.
    mapping(address account => uint256) public owed;
    /// @notice Of what the account paid toward what it owed, how much has been paid back after a shop refunded.
    mapping(address account => uint256) public owedPaid;
    mapping(address account => uint256) public owedRefunded;
    /// @notice Issuer references (a salted hash of the issuer's event id) already acted on. Each moves money once,
    /// so a notice delivered twice, or read back by the sweep as well, can't capture or refund twice.
    mapping(bytes32 ref => bool) public refUsed;

    event HoldPlaced(
        bytes32 indexed holdId,
        address indexed account,
        bytes32 indexed allowanceId,
        uint256 amount,
        uint8 shopKind,
        uint48 expiresAt
    );
    event HoldCaptured(bytes32 indexed holdId, uint256 amount, uint256 capturedTotal, uint256 stillHeld);
    event HoldReturned(bytes32 indexed holdId, uint256 amount, uint256 stillHeld, ReturnReason reason);
    event HoldReclaimed(bytes32 indexed holdId, address caller, uint256 amount);
    event CaptureRefunded(bytes32 indexed holdId, uint256 amount, uint256 refundedTotal);
    event OwedRecorded(
        address indexed account, bytes32 indexed allowanceId, bytes32 ref, uint256 amount, uint256 owedNow
    );
    event OwedPaid(address indexed account, address payer, uint256 amount, uint256 owedNow);
    event OwedCleared(address indexed account, bytes32 ref, uint256 amount, uint256 owedNow);
    event PaidOwedRefunded(address indexed account, bytes32 ref, uint256 amount, uint256 refundedTotal);

    error NotAllowances(address caller);
    error HoldExists(bytes32 holdId);
    error HoldLifeOutOfRange(uint256 expiresAt, uint256 earliest, uint256 latest);
    error OwedOpen(address account, uint256 owed);
    error NotOpen(bytes32 holdId, Status status);
    error OverHeld(bytes32 holdId, uint256 amount, uint256 held);
    error AfterExpiry(uint256 nowTime, uint256 expiresAt);
    error BeforeExpiry(uint256 nowTime, uint256 expiresAt);
    error OverRefund(bytes32 holdId, uint256 refundedSoFar, uint256 amount, uint256 captured);
    error AfterRefundBy(uint256 nowTime, uint256 refundBy);
    error RefAlreadyUsed(bytes32 ref);
    error UnknownCard(bytes32 allowanceId);
    error OverOwed(address account, uint256 amount, uint256 owed);
    error OverPaidOwed(address account, uint256 amount, uint256 refundable);
    error NotSettlerOrRefunder(address caller);
    error BadWindows();

    struct Windows {
        uint32 minHoldLife;
        uint32 maxHoldLife;
        uint32 refundWindow;
    }

    constructor(Setup memory s, address allowances, Windows memory w) HeldMoney(s) {
        if (allowances == address(0)) revert ZeroAddress();
        if (w.minHoldLife == 0 || w.minHoldLife > w.maxHoldLife) revert BadWindows();
        ALLOWANCES = allowances;
        MIN_HOLD_LIFE = w.minHoldLife;
        MAX_HOLD_LIFE = w.maxHoldLife;
        REFUND_WINDOW = w.refundWindow;
    }

    // ------------------------------------------------------------------ the hold

    /// @notice Holds money for a purchase. Only `Allowances` calls this, after checking the card's limit and moving
    /// the money to itself; this contract pulls it.
    /// @param holdId A salted hash of the issuer's purchase id: the same purchase can never be held twice.
    function hold(
        bytes32 holdId,
        address account,
        bytes32 allowanceId,
        uint128 amount,
        uint8 shopKind,
        uint48 expiresAt
    ) external nonReentrant {
        if (msg.sender != ALLOWANCES) revert NotAllowances(msg.sender);
        Hold storage h = holds[holdId];
        if (h.status != Status.None) revert HoldExists(holdId);
        uint256 earliest = block.timestamp + MIN_HOLD_LIFE;
        uint256 latest = block.timestamp + MAX_HOLD_LIFE;
        if (expiresAt < earliest || expiresAt > latest) revert HoldLifeOutOfRange(expiresAt, earliest, latest);
        uint256 owedNow = owed[account];
        if (owedNow != 0) revert OwedOpen(account, owedNow);

        h.account = account;
        h.createdAt = uint48(block.timestamp);
        h.expiresAt = expiresAt;
        h.held = amount;
        h.allowanceId = allowanceId;
        h.shopKind = shopKind;
        h.status = Status.Open;

        _countIn(account, amount);
        emit HoldPlaced(holdId, account, allowanceId, amount, shopKind, expiresAt);
        _pullExact(ALLOWANCES, amount);
    }

    // ------------------------------------------------------------------ following the issuer

    /// @notice The shop charged `amount` (all or part of the hold): it goes on to settlement. What is left stays held
    /// until the issuer drops it. Refused from `expiresAt`.
    function capture(bytes32 holdId, uint128 amount, bytes32 ref) external nonReentrant onlyRole(SETTLER_ROLE) {
        if (amount == 0) revert ZeroAmount();
        _useRef(ref);
        Hold storage h = holds[holdId];
        if (h.status != Status.Open) revert NotOpen(holdId, h.status);
        if (block.timestamp >= h.expiresAt) revert AfterExpiry(block.timestamp, h.expiresAt);
        if (amount > h.held) revert OverHeld(holdId, amount, h.held);
        uint128 left = h.held - amount;
        h.held = left;
        h.captured += amount;
        if (left == 0) h.status = Status.Closed;
        emit HoldCaptured(holdId, amount, h.captured, left);
        _settle(h.account, amount);
    }

    /// @notice The shop cancelled, or the issuer dropped what it still held: `amount` goes back to the account.
    /// Works while paused.
    function release(bytes32 holdId, uint128 amount, ReturnReason reason, bytes32 ref) external nonReentrant {
        _onlySettlerOrRefunder();
        if (amount == 0) revert ZeroAmount();
        _useRef(ref);
        Hold storage h = holds[holdId];
        if (h.status != Status.Open) revert NotOpen(holdId, h.status);
        if (amount > h.held) revert OverHeld(holdId, amount, h.held);
        _return(holdId, h, amount);
        emit HoldReturned(holdId, amount, h.held, reason);
    }

    /// @notice The hold ran out: anyone may send what is left back to the account. Works while paused.
    function releaseExpired(bytes32 holdId) external nonReentrant {
        Hold storage h = holds[holdId];
        if (h.status != Status.Open) revert NotOpen(holdId, h.status);
        if (block.timestamp < h.expiresAt) revert BeforeExpiry(block.timestamp, h.expiresAt);
        uint128 amount = h.held;
        _return(holdId, h, amount);
        emit HoldReclaimed(holdId, msg.sender, amount);
    }

    /// @notice The shop refunded after charging: pays the account back from the reserve, in parts if needed, never
    /// more than was captured in all, until `createdAt + REFUND_WINDOW`. Works while paused.
    function refundCaptured(bytes32 holdId, uint128 amount, bytes32 ref) external nonReentrant {
        _onlySettlerOrRefunder();
        if (amount == 0) revert ZeroAmount();
        _useRef(ref);
        Hold storage h = holds[holdId];
        if (h.status == Status.None) revert NotOpen(holdId, h.status);
        uint256 refundBy = uint256(h.createdAt) + REFUND_WINDOW;
        if (block.timestamp >= refundBy) revert AfterRefundBy(block.timestamp, refundBy);
        uint256 total = uint256(h.refunded) + amount;
        if (total > h.captured) revert OverRefund(holdId, h.refunded, amount, h.captured);
        h.refunded = uint128(total);
        emit CaptureRefunded(holdId, amount, total);
        _payFromReserve(h.account, amount);
        IAllowances(ALLOWANCES).credit(holdId, amount);
    }

    // ------------------------------------------------------------------ what an account owes

    /// @notice A shop charged more than was held, or charged with no approval: Uchi paid the issuer and the card's
    /// account owes it. Each issuer reference is recorded once. Recording takes nothing from the account: paying is
    /// the account's own act, never above what is recorded.
    function recordOwed(bytes32 ref, bytes32 allowanceId, uint128 amount) external onlyRole(SETTLER_ROLE) {
        if (amount == 0) revert ZeroAmount();
        address account = IAllowances(ALLOWANCES).accountOf(allowanceId);
        if (account == address(0)) revert UnknownCard(allowanceId);
        _useRef(ref);
        uint256 owedNow = owed[account] + amount;
        owed[account] = owedNow;
        emit OwedRecorded(account, allowanceId, ref, amount, owedNow);
    }

    /// @notice Pays what an account owes, from the caller (usually the account, in one batch with an approval).
    function payOwed(address account, uint128 amount) external nonReentrant {
        uint256 owedNow = owed[account];
        if (amount == 0) revert ZeroAmount();
        if (amount > owedNow) revert OverOwed(account, amount, owedNow);
        owedNow -= amount;
        owed[account] = owedNow;
        owedPaid[account] += amount;
        emit OwedPaid(account, msg.sender, amount, owedNow);
        TOKEN.safeTransferFrom(msg.sender, SETTLEMENT, amount);
    }

    /// @notice Forgives what an account owes (recorded by mistake, the shop refunded before it was paid, or Uchi
    /// absorbs it). Only lowers what is owed.
    function clearOwed(bytes32 ref, address account, uint128 amount) external onlyRole(SETTLER_ROLE) {
        uint256 owedNow = owed[account];
        if (amount == 0) revert ZeroAmount();
        if (amount > owedNow) revert OverOwed(account, amount, owedNow);
        _useRef(ref);
        owedNow -= amount;
        owed[account] = owedNow;
        emit OwedCleared(account, ref, amount, owedNow);
    }

    /// @notice The shop refunded a charge the account had already paid as owed: pays it back from the reserve, never
    /// more than the account paid toward what it owed.
    function refundPaidOwed(bytes32 ref, address account, uint128 amount) external nonReentrant {
        _onlySettlerOrRefunder();
        if (amount == 0) revert ZeroAmount();
        uint256 refundable = owedPaid[account] - owedRefunded[account];
        if (amount > refundable) revert OverPaidOwed(account, amount, refundable);
        _useRef(ref);
        uint256 total = owedRefunded[account] + amount;
        owedRefunded[account] = total;
        emit PaidOwedRefunded(account, ref, amount, total);
        _payFromReserve(account, amount);
    }

    // ------------------------------------------------------------------ internals

    function _return(bytes32 holdId, Hold storage h, uint128 amount) private {
        uint128 left = h.held - amount;
        h.held = left;
        h.returned += amount;
        if (left == 0) h.status = Status.Closed;
        _giveBack(h.account, amount);
        IAllowances(ALLOWANCES).credit(holdId, amount);
    }

    function _useRef(bytes32 ref) private {
        if (refUsed[ref]) revert RefAlreadyUsed(ref);
        refUsed[ref] = true;
    }

    function _onlySettlerOrRefunder() private view {
        if (!hasRole(SETTLER_ROLE, msg.sender) && !hasRole(REFUNDER_ROLE, msg.sender)) {
            revert NotSettlerOrRefunder(msg.sender);
        }
    }
}
