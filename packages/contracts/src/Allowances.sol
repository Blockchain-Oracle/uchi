// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IAllowances} from "./interfaces/IAllowances.sol";
import {IBillEscrow, Order} from "./interfaces/IBillEscrow.sol";
import {ICardHolds} from "./interfaces/ICardHolds.sol";

/// @title Allowances
/// @notice What an AI app, a schedule or a card may spend from a person's account, signed once by the person and
/// enforced here: a cap per period, the most per spend, a lifetime cap, a start and an end, which bills (a Merkle
/// root of recipients) and which kinds of shop (one bit each). A spender can only pay a bill into `BillEscrow` or
/// hold money for a purchase in `CardHolds`, in the same call; this contract never keeps a balance. Money that comes
/// back is credited to the period it was spent in. Every refusal carries the numbers that caused it.
contract Allowances is EIP712, ReentrancyGuard, IAllowances {
    using SafeERC20 for IERC20;

    bytes32 public constant ALLOWANCE_TYPEHASH = keccak256(
        "Allowance(address account,address spender,address cardKey,uint128 capPerPeriod,uint128 maxPerSpend,uint128 lifetimeCap,uint32 period,uint48 start,uint48 end,bytes32 billsRoot,uint256 shopKinds,uint256 salt)"
    );
    bytes32 public constant PAY_BILL_TYPEHASH =
        keccak256("PayBill(bytes32 allowanceId,bytes32 orderId,uint128 amount,uint256 deadline)");
    bytes32 public constant HOLD_TYPEHASH = keccak256(
        "Hold(bytes32 allowanceId,bytes32 holdId,uint128 asked,uint128 amount,uint8 shopKind,uint48 expiresAt,uint256 deadline)"
    );

    /// @notice A hold may exceed what the shop asked by at most this share (a tip, a fuel or hotel top-up), so the
    /// shop can charge a little more than it asked without the purchase owing. Plus `MARGIN_ROUNDING`.
    uint256 public constant MAX_MARGIN_BPS = 2_000;
    /// @notice One cent of the token: the margin is rounded up to whole cents.
    uint256 public immutable MARGIN_ROUNDING;
    bytes32 public constant REVOKE_TYPEHASH = keccak256("RevokeAsSpender(bytes32 allowanceId,uint256 deadline)");

    /// @notice The three period lengths an allowance may use, counted in fixed blocks from its start.
    uint32 public constant DAY = 1 days;
    uint32 public constant WEEK = 7 days;
    uint32 public constant THIRTY_DAYS = 30 days;

    /// @notice What the person signs.
    struct Allowance {
        address account;
        /// @dev Signs bills (an AI app's key held by the worker, or the keeper for an auto top-up); 0 = no bills.
        address spender;
        /// @dev Signs card holds (the card's key held by the gateway); 0 = no card.
        address cardKey;
        uint128 capPerPeriod;
        uint128 maxPerSpend;
        uint128 lifetimeCap;
        uint32 period;
        uint48 start;
        uint48 end;
        /// @dev Merkle root of allowed recipient hashes (leaves hashed twice); 0 = no bills.
        bytes32 billsRoot;
        /// @dev Bit k on = kind of shop k allowed; 0 = no card.
        uint256 shopKinds;
        uint256 salt;
    }

    struct AllowanceState {
        address account;
        uint48 start;
        uint48 end;
        address spender;
        uint32 period;
        bool revoked;
        address cardKey;
        uint128 capPerPeriod;
        uint128 maxPerSpend;
        uint128 lifetimeCap;
        /// @dev Counted gross: money that comes back restores the period, never the lifetime.
        uint128 spentLifetime;
        bytes32 billsRoot;
        uint256 shopKinds;
    }

    /// @notice One spend, kept so money that comes back is credited to its period, once.
    struct Spend {
        bytes32 allowanceId;
        uint64 periodIndex;
        uint128 amount;
        uint128 returned;
    }

    IERC20 public immutable TOKEN;
    IBillEscrow public immutable ESCROW;
    ICardHolds public immutable HOLDS;

    mapping(bytes32 allowanceId => AllowanceState) public allowances;
    mapping(bytes32 allowanceId => mapping(uint256 periodIndex => uint128)) public spentIn;
    mapping(bytes32 allowanceId => mapping(uint256 periodIndex => bool)) public skipped;
    mapping(address source => mapping(bytes32 ref => Spend)) public spends;
    /// @notice What the account's live allowances may still spend in all. The app sets the account's tUSD8 approval
    /// to this on every grant, change and stop, so a spend never meets a short approval.
    mapping(address account => uint256) public requiredApproval;

    enum Kind {
        Bill,
        Hold
    }

    event AllowanceApproved(
        bytes32 indexed allowanceId,
        address indexed account,
        address indexed spender,
        address cardKey,
        uint256 capPerPeriod,
        uint256 maxPerSpend,
        uint256 lifetimeCap,
        uint32 period,
        uint48 start,
        uint48 end,
        bytes32 billsRoot,
        uint256 shopKinds
    );
    event AllowanceSpent(
        bytes32 indexed allowanceId,
        bytes32 indexed ref,
        Kind kind,
        uint256 amount,
        uint256 periodIndex,
        uint256 spentThisPeriod,
        uint256 periodEnd
    );
    event AllowanceCredited(bytes32 indexed allowanceId, bytes32 indexed ref, uint256 amount, uint256 periodIndex);
    event CreditAfterPeriod(bytes32 indexed allowanceId, bytes32 indexed ref, uint256 amount, uint256 periodIndex);
    event AllowanceRevoked(bytes32 indexed allowanceId, address by);
    /// @notice An allowance past its end was closed: what it could no longer spend left `requiredApproval`.
    event AllowanceClosed(bytes32 indexed allowanceId);
    event PeriodSkipped(bytes32 indexed allowanceId, uint256 periodIndex);

    error ZeroAddress();
    error AllowanceExists(bytes32 allowanceId);
    error UnknownAllowance(bytes32 allowanceId);
    error BadAllowance(string why);
    error NotAccount(address caller, address account);
    error BadAccountSignature(bytes32 allowanceId);
    error BadSpenderSignature(bytes32 allowanceId);
    error SignatureExpired(uint256 deadline, uint256 nowTime);
    error AllowanceIsRevoked(bytes32 allowanceId);
    error AllowanceNotActive(bytes32 allowanceId, uint256 nowTime, uint256 start, uint256 end);
    error OverMaxPerSpend(bytes32 allowanceId, uint256 requested, uint256 most);
    /// @notice A hold below what the shop asked, or above it by more than the margin allows.
    error BadHoldAmount(bytes32 allowanceId, uint256 asked, uint256 amount, uint256 most);
    error AllowanceExceeded(
        bytes32 allowanceId, uint256 requested, uint256 spentThisPeriod, uint256 cap, uint256 periodEnd
    );
    error LifetimeExceeded(bytes32 allowanceId, uint256 requested, uint256 spentLifetime, uint256 lifetimeCap);
    error PeriodIsSkipped(bytes32 allowanceId, uint256 periodIndex);
    error RecipientNotAllowed(bytes32 allowanceId, bytes32 recipientHash);
    error ShopKindNotAllowed(bytes32 allowanceId, uint8 shopKind);
    error NotEnoughDollars(address account, uint256 balance, uint256 requested);
    error WrongPayer(address orderPayer, address account);
    error AlreadySpent(bytes32 ref);
    error NotSource(address caller);
    error PeriodPassed(bytes32 allowanceId, uint256 periodIndex, uint256 currentIndex);
    error NotEnded(bytes32 allowanceId, uint256 nowTime, uint256 end);

    constructor(IERC20 token, IBillEscrow escrow, ICardHolds holdsContract) EIP712("Uchi Allowances", "1") {
        if (address(token) == address(0) || address(escrow) == address(0) || address(holdsContract) == address(0)) {
            revert ZeroAddress();
        }
        TOKEN = token;
        uint8 decimals = IERC20Metadata(address(token)).decimals();
        MARGIN_ROUNDING = decimals >= 2 ? 10 ** (decimals - 2) : 1;
        ESCROW = escrow;
        HOLDS = holdsContract;
    }

    // ------------------------------------------------------------------ views

    /// @notice The allowance id: the EIP-712 hash of what the person signs, on this contract's domain.
    function hashAllowance(Allowance calldata a) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    ALLOWANCE_TYPEHASH,
                    a.account,
                    a.spender,
                    a.cardKey,
                    a.capPerPeriod,
                    a.maxPerSpend,
                    a.lifetimeCap,
                    a.period,
                    a.start,
                    a.end,
                    a.billsRoot,
                    a.shopKinds,
                    a.salt
                )
            )
        );
    }

    function hashPayBill(bytes32 allowanceId, bytes32 orderId, uint128 amount, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return _hashTypedDataV4(keccak256(abi.encode(PAY_BILL_TYPEHASH, allowanceId, orderId, amount, deadline)));
    }

    function hashHold(
        bytes32 allowanceId,
        bytes32 holdId,
        uint128 asked,
        uint128 amount,
        uint8 shopKind,
        uint48 expiresAt,
        uint256 deadline
    ) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(abi.encode(HOLD_TYPEHASH, allowanceId, holdId, asked, amount, shopKind, expiresAt, deadline))
        );
    }

    function hashRevoke(bytes32 allowanceId, uint256 deadline) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(REVOKE_TYPEHASH, allowanceId, deadline)));
    }

    /// @notice The Merkle leaf for one allowed recipient (hashed twice, so a node can never pass as a leaf).
    function recipientLeaf(bytes32 recipientHash) public pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(recipientHash))));
    }

    function accountOf(bytes32 allowanceId) external view returns (address) {
        return allowances[allowanceId].account;
    }

    /// @notice Where an allowance stands now, for a spender's check before it asks and for the screens.
    /// @return active False before `start`, from `end`, or once revoked.
    /// @return periodIndex The current period, counted from 0 at `start`.
    /// @return periodEnd When the current period ends (never after `end`).
    /// @return spentThisPeriod What was spent in the current period, net of what came back.
    /// @return leftThisPeriod What may still be spent before `periodEnd`, given the lifetime cap too.
    function available(bytes32 allowanceId)
        external
        view
        returns (bool active, uint256 periodIndex, uint256 periodEnd, uint256 spentThisPeriod, uint256 leftThisPeriod)
    {
        AllowanceState storage s = allowances[allowanceId];
        // Unknown, or a grant cancelled before it was submitted (no period).
        if (s.account == address(0) || s.period == 0) return (false, 0, 0, 0, 0);
        if (block.timestamp < s.start) return (false, 0, _periodEnd(s, 0), 0, 0);
        periodIndex = (block.timestamp - s.start) / s.period;
        periodEnd = _periodEnd(s, periodIndex);
        spentThisPeriod = spentIn[allowanceId][periodIndex];
        active = !s.revoked && block.timestamp < s.end;
        if (active && !skipped[allowanceId][periodIndex]) {
            uint256 left = s.capPerPeriod - spentThisPeriod;
            uint256 lifetimeLeft = s.lifetimeCap - s.spentLifetime;
            leftThisPeriod = left < lifetimeLeft ? left : lifetimeLeft;
        }
    }

    // ------------------------------------------------------------------ grant

    /// @notice The account grants an allowance (a passkey account does this in one batch with its tUSD8 approval).
    function approve(Allowance calldata a) external returns (bytes32 allowanceId) {
        if (msg.sender != a.account) revert NotAccount(msg.sender, a.account);
        allowanceId = _approve(a);
    }

    /// @notice Grants an allowance with the account's signature over it (an EOA, or a contract account through
    /// ERC-1271). Anyone may submit it.
    function approveWithSig(Allowance calldata a, bytes calldata signature) external returns (bytes32 allowanceId) {
        bytes32 id = hashAllowance(a);
        if (!SignatureChecker.isValidSignatureNowCalldata(a.account, id, signature)) {
            revert BadAccountSignature(id);
        }
        allowanceId = _approve(a);
    }

    // ------------------------------------------------------------------ spend

    /// @notice Pays a bill under an allowance, with the spender's `PayBill` signature. Checks every rule, moves the
    /// money from the account and funds the order in `BillEscrow`, all in this call. Anyone may submit it.
    function payBillWithSig(
        bytes32 allowanceId,
        Order calldata order,
        bytes calldata quoteSig,
        bytes32[] calldata proof,
        uint256 deadline,
        bytes calldata spenderSig
    ) external nonReentrant returns (bytes32 orderId) {
        AllowanceState storage s = _live(allowanceId);
        orderId = ESCROW.hashOrder(order);
        _checkSigner(
            s.spender, allowanceId, hashPayBill(allowanceId, orderId, order.amount, deadline), deadline, spenderSig
        );
        if (
            s.billsRoot == bytes32(0)
                || !MerkleProof.verifyCalldata(proof, s.billsRoot, recipientLeaf(order.recipientHash))
        ) {
            revert RecipientNotAllowed(allowanceId, order.recipientHash);
        }
        address account = s.account;
        if (order.payer != address(0) && order.payer != account) revert WrongPayer(order.payer, account);

        _spend(s, allowanceId, address(ESCROW), orderId, order.amount, order.amount, Kind.Bill);
        ESCROW.fundFromAllowance(order, quoteSig, account, allowanceId);
        _afterSpend(address(ESCROW));
    }

    /// @notice Holds money for a card purchase under an allowance, with the card key's `Hold` signature. Checks every
    /// rule, moves the money from the account and makes the hold in `CardHolds`, all in this call.
    /// `asked` is what the shop asked for: the most per purchase applies to it. `amount` is what the card key asks to
    /// hold: `asked` plus a margin of at most `MAX_MARGIN_BPS` (and a cent of rounding). The margin is held only as far
    /// as the room this period, the lifetime cap and the balance allow, so it never turns an allowed purchase into a
    /// refusal; what is held counts in the period until it comes back.
    /// @return held What was held: from `asked` up to `amount`.
    function holdWithSig(
        bytes32 allowanceId,
        bytes32 holdId,
        uint128 asked,
        uint128 amount,
        uint8 shopKind,
        uint48 expiresAt,
        uint256 deadline,
        bytes calldata spenderSig
    ) external nonReentrant returns (uint128 held) {
        AllowanceState storage s = _live(allowanceId);
        _checkSigner(
            s.cardKey,
            allowanceId,
            hashHold(allowanceId, holdId, asked, amount, shopKind, expiresAt, deadline),
            deadline,
            spenderSig
        );
        if ((s.shopKinds >> shopKind) & 1 == 0) revert ShopKindNotAllowed(allowanceId, shopKind);
        uint256 most = uint256(asked) + (uint256(asked) * MAX_MARGIN_BPS + 9_999) / 10_000 + MARGIN_ROUNDING;
        if (asked == 0 || amount < asked || amount > most) revert BadHoldAmount(allowanceId, asked, amount, most);

        held = amount;
        if (held > asked) {
            uint256 room = _room(s, allowanceId);
            if (held > room) held = room > asked ? uint128(room) : asked;
        }
        _spend(s, allowanceId, address(HOLDS), holdId, held, asked, Kind.Hold);
        HOLDS.hold(holdId, s.account, allowanceId, held, shopKind, expiresAt);
        _afterSpend(address(HOLDS));
    }

    /// @dev What may still leave the account under this allowance now: the period's room, the lifetime's, the balance.
    function _room(AllowanceState storage s, bytes32 id) private view returns (uint256 room) {
        uint256 idx = (block.timestamp - s.start) / s.period;
        room = s.capPerPeriod - spentIn[id][idx];
        uint256 lifetimeLeft = s.lifetimeCap - s.spentLifetime;
        if (lifetimeLeft < room) room = lifetimeLeft;
        uint256 balance = TOKEN.balanceOf(s.account);
        if (balance < room) room = balance;
    }

    // ------------------------------------------------------------------ money that comes back

    /// @inheritdoc IAllowances
    function credit(bytes32 ref, uint256 amount) external {
        if (msg.sender != address(ESCROW) && msg.sender != address(HOLDS)) revert NotSource(msg.sender);
        Spend storage sp = spends[msg.sender][ref];
        if (sp.amount == 0) return;
        uint256 room = sp.amount - sp.returned;
        if (amount > room) amount = room;
        if (amount == 0) return;
        sp.returned += uint128(amount);

        bytes32 id = sp.allowanceId;
        AllowanceState storage s = allowances[id];
        uint256 idx = sp.periodIndex;
        bool open = !s.revoked && block.timestamp < s.end && (block.timestamp - s.start) / s.period == idx;
        if (open) {
            spentIn[id][idx] -= uint128(amount);
            emit AllowanceCredited(id, ref, amount, idx);
        } else {
            emit CreditAfterPeriod(id, ref, amount, idx);
        }
    }

    // ------------------------------------------------------------------ stop

    /// @notice The account ends an allowance at once.
    function revoke(bytes32 allowanceId) external {
        AllowanceState storage s = allowances[allowanceId];
        if (s.account == address(0)) revert UnknownAllowance(allowanceId);
        if (msg.sender != s.account) revert NotAccount(msg.sender, s.account);
        _revoke(s, allowanceId);
    }

    /// @notice Closes an allowance past its end, so what it can no longer spend leaves the account's
    /// `requiredApproval`. Anyone may call it (the app does, in the batch that sets the next approval).
    function closeEnded(bytes32 allowanceId) external {
        AllowanceState storage s = allowances[allowanceId];
        if (s.account == address(0)) revert UnknownAllowance(allowanceId);
        if (s.revoked) revert AllowanceIsRevoked(allowanceId);
        if (block.timestamp < s.end) revert NotEnded(allowanceId, block.timestamp, s.end);
        _close(s);
        emit AllowanceClosed(allowanceId);
    }

    /// @notice A spender ends its own allowance (Stop on a chat card, or a card stopped from the gateway), with its
    /// `RevokeAsSpender` signature. Either key of the allowance may do it; it ends both.
    function revokeAsSpender(bytes32 allowanceId, uint256 deadline, bytes calldata spenderSig) external {
        AllowanceState storage s = allowances[allowanceId];
        if (s.account == address(0)) revert UnknownAllowance(allowanceId);
        if (block.timestamp > deadline) revert SignatureExpired(deadline, block.timestamp);
        bytes32 digest = hashRevoke(allowanceId, deadline);
        bool bySpender =
            s.spender != address(0) && SignatureChecker.isValidSignatureNowCalldata(s.spender, digest, spenderSig);
        bool byCard = !bySpender && s.cardKey != address(0)
            && SignatureChecker.isValidSignatureNowCalldata(s.cardKey, digest, spenderSig);
        if (!bySpender && !byCard) revert BadSpenderSignature(allowanceId);
        _revoke(s, allowanceId);
    }

    /// @notice The account cancels a grant it signed but that was never submitted, so the signature can't be used.
    function cancelGrant(Allowance calldata a) external returns (bytes32 allowanceId) {
        if (msg.sender != a.account) revert NotAccount(msg.sender, a.account);
        allowanceId = hashAllowance(a);
        AllowanceState storage s = allowances[allowanceId];
        if (s.account != address(0)) revert AllowanceExists(allowanceId);
        s.account = a.account;
        s.revoked = true;
        emit AllowanceRevoked(allowanceId, msg.sender);
    }

    /// @notice The account skips one period (an auto top-up it doesn't want this time): nothing can be spent in it.
    function skipPeriod(bytes32 allowanceId, uint256 periodIndex) external {
        AllowanceState storage s = allowances[allowanceId];
        if (s.account == address(0)) revert UnknownAllowance(allowanceId);
        if (msg.sender != s.account) revert NotAccount(msg.sender, s.account);
        if (s.revoked) revert AllowanceIsRevoked(allowanceId);
        if (block.timestamp >= s.start) {
            uint256 current = (block.timestamp - s.start) / s.period;
            if (periodIndex < current) revert PeriodPassed(allowanceId, periodIndex, current);
        }
        skipped[allowanceId][periodIndex] = true;
        emit PeriodSkipped(allowanceId, periodIndex);
    }

    // ------------------------------------------------------------------ internals

    function _approve(Allowance calldata a) private returns (bytes32 id) {
        if (a.account == address(0)) revert ZeroAddress();
        if (a.period != DAY && a.period != WEEK && a.period != THIRTY_DAYS) revert BadAllowance("period");
        if (a.start >= a.end || a.end <= block.timestamp) revert BadAllowance("dates");
        if (a.maxPerSpend == 0 || a.maxPerSpend > a.capPerPeriod || a.capPerPeriod > a.lifetimeCap) {
            revert BadAllowance("amounts");
        }
        if (a.billsRoot == bytes32(0) && a.shopKinds == 0) revert BadAllowance("nothing allowed");
        if ((a.billsRoot == bytes32(0)) != (a.spender == address(0))) revert BadAllowance("bills and spender");
        if ((a.shopKinds == 0) != (a.cardKey == address(0))) revert BadAllowance("shops and card key");
        id = hashAllowance(a);
        AllowanceState storage s = allowances[id];
        if (s.account != address(0)) revert AllowanceExists(id);
        s.account = a.account;
        s.start = a.start;
        s.end = a.end;
        s.spender = a.spender;
        s.cardKey = a.cardKey;
        s.period = a.period;
        s.capPerPeriod = a.capPerPeriod;
        s.maxPerSpend = a.maxPerSpend;
        s.lifetimeCap = a.lifetimeCap;
        s.billsRoot = a.billsRoot;
        s.shopKinds = a.shopKinds;
        requiredApproval[a.account] += a.lifetimeCap;
        emit AllowanceApproved(
            id,
            a.account,
            a.spender,
            a.cardKey,
            a.capPerPeriod,
            a.maxPerSpend,
            a.lifetimeCap,
            a.period,
            a.start,
            a.end,
            a.billsRoot,
            a.shopKinds
        );
    }

    function _live(bytes32 id) private view returns (AllowanceState storage s) {
        s = allowances[id];
        if (s.account == address(0)) revert UnknownAllowance(id);
        if (s.revoked) revert AllowanceIsRevoked(id);
        if (block.timestamp < s.start || block.timestamp >= s.end) {
            revert AllowanceNotActive(id, block.timestamp, s.start, s.end);
        }
    }

    function _checkSigner(address signer, bytes32 id, bytes32 digest, uint256 deadline, bytes calldata signature)
        private
        view
    {
        if (block.timestamp > deadline) revert SignatureExpired(deadline, block.timestamp);
        if (signer == address(0) || !SignatureChecker.isValidSignatureNowCalldata(signer, digest, signature)) {
            revert BadSpenderSignature(id);
        }
    }

    /// @dev Checks the amounts, records the spend and moves the money from the account to this contract, approved
    /// for exactly `amount` to `source`, which pulls it in the next call.
    /// @param priced What the most per spend applies to: the bill's amount, or what the shop asked for a hold.
    function _spend(
        AllowanceState storage s,
        bytes32 id,
        address source,
        bytes32 ref,
        uint128 amount,
        uint256 priced,
        Kind kind
    ) private {
        if (priced > s.maxPerSpend) revert OverMaxPerSpend(id, priced, s.maxPerSpend);
        uint256 idx = (block.timestamp - s.start) / s.period;
        if (skipped[id][idx]) revert PeriodIsSkipped(id, idx);
        uint256 periodEnd = _periodEnd(s, idx);
        uint256 spent = spentIn[id][idx];
        if (spent + amount > s.capPerPeriod) revert AllowanceExceeded(id, amount, spent, s.capPerPeriod, periodEnd);
        if (uint256(s.spentLifetime) + amount > s.lifetimeCap) {
            revert LifetimeExceeded(id, amount, s.spentLifetime, s.lifetimeCap);
        }
        address account = s.account;
        uint256 balance = TOKEN.balanceOf(account);
        if (balance < amount) revert NotEnoughDollars(account, balance, amount);
        Spend storage sp = spends[source][ref];
        if (sp.amount != 0) revert AlreadySpent(ref);

        spentIn[id][idx] = uint128(spent + amount);
        s.spentLifetime += amount;
        requiredApproval[account] -= amount;
        sp.allowanceId = id;
        sp.periodIndex = uint64(idx);
        sp.amount = amount;
        emit AllowanceSpent(id, ref, kind, amount, idx, spent + amount, periodEnd);

        TOKEN.safeTransferFrom(account, address(this), amount);
        TOKEN.forceApprove(source, amount);
    }

    /// @dev The destination pulled everything: nothing stays here and no approval is left behind.
    function _afterSpend(address source) private view {
        assert(TOKEN.allowance(address(this), source) == 0);
    }

    function _revoke(AllowanceState storage s, bytes32 id) private {
        if (s.revoked) revert AllowanceIsRevoked(id);
        _close(s);
        emit AllowanceRevoked(id, msg.sender);
    }

    /// @dev Ends the allowance for good and takes what it could still spend out of the account's required approval.
    function _close(AllowanceState storage s) private {
        s.revoked = true;
        requiredApproval[s.account] -= s.lifetimeCap - s.spentLifetime;
    }

    function _periodEnd(AllowanceState storage s, uint256 idx) private view returns (uint256) {
        uint256 e = uint256(s.start) + (idx + 1) * s.period;
        return e < s.end ? e : s.end;
    }
}
