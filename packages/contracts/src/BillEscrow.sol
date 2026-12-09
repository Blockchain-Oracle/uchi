// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {HeldMoney} from "./HeldMoney.sol";
import {IAllowances} from "./interfaces/IAllowances.sol";
import {IBillEscrow, Order} from "./interfaces/IBillEscrow.sol";
import {IERC3009} from "./interfaces/IERC3009.sol";

/// @title BillEscrow
/// @notice Holds the money for one bill until the biller delivers it. Delivered: the money goes on to the settlement
/// address. Failed: it goes back to the payer at once. Nobody acted by the deadline: anyone can send it back to the
/// payer. Three ways to pay: from the payer's own account, with a token authorization the payer signed (a pay link
/// paid from any wallet), or through an allowance the payer granted (an AI app or an auto top-up).
/// @dev The escrow's shape is credited in CREDITS.md; this contract is written for Uchi.
contract BillEscrow is HeldMoney, EIP712, IBillEscrow {
    /// @notice Signs quotes (web). Its signature over the order is needed to fund it.
    bytes32 public constant QUOTER_ROLE = keccak256("QUOTER_ROLE");
    /// @notice Releases delivered bills and refunds failed ones (worker).
    bytes32 public constant FULFILLER_ROLE = keccak256("FULFILLER_ROLE");
    /// @notice Can only give money back (its own key lane in the worker).
    bytes32 public constant REFUNDER_ROLE = keccak256("REFUNDER_ROLE");

    bytes32 public constant ORDER_TYPEHASH = keccak256(
        "Order(address payer,uint128 amount,uint48 payBy,uint32 deliverWindow,bytes32 recipientHash,bytes32 billHash,bytes32 linkId,uint256 salt)"
    );

    enum Status {
        None,
        Held,
        Released,
        Refunded,
        Reclaimed
    }

    enum Method {
        Sender,
        Authorization,
        Allowance
    }

    /// @notice Why a held bill was refunded (shown to the payer).
    enum RefundReason {
        BillerFailed,
        PriceChanged,
        NameChanged,
        Cancelled,
        Other
    }

    struct OrderState {
        address payer;
        uint48 deliverBy;
        Status status;
        Method method;
        uint128 amount;
        uint128 refundedAfterDelivery;
        bytes32 linkId;
        bytes32 allowanceId;
    }

    /// @notice The only contract that may fund an order through an allowance.
    address public immutable ALLOWANCES;
    /// @notice Bounds on the delivery window a quote may set.
    uint32 public immutable MIN_DELIVER_WINDOW;
    uint32 public immutable MAX_DELIVER_WINDOW;
    /// @notice After `deliverBy`, how long a delivered bill can still be refunded from the reserve.
    uint32 public immutable REFUND_WINDOW;

    mapping(bytes32 orderId => OrderState) public orders;
    /// @notice The order currently paying each pay link (Held or Released), or 0.
    mapping(bytes32 linkId => bytes32 orderId) public liveOrderOfLink;
    /// @notice References of refunds after delivery already paid (each once, so a retried request can't pay twice).
    mapping(bytes32 ref => bool) public refundRefUsed;

    event OrderFunded(
        bytes32 indexed orderId,
        address indexed payer,
        bytes32 indexed linkId,
        bytes32 recipientHash,
        uint256 amount,
        uint48 deliverBy,
        Method method,
        bytes32 allowanceId
    );
    event OrderReleased(bytes32 indexed orderId, bytes32 proofHash, uint256 amount);
    event OrderRefunded(bytes32 indexed orderId, address indexed payer, uint256 amount, RefundReason reason);
    event OrderReclaimed(bytes32 indexed orderId, address indexed payer, address caller, uint256 amount);
    event DeliveredOrderRefunded(bytes32 indexed orderId, address indexed payer, uint256 amount, uint256 refundedTotal);

    error AfterPayBy(uint256 nowTime, uint256 payBy);
    error DeliverWindowOutOfRange(uint256 window, uint256 min, uint256 max);
    error WrongPayer(address payer, address required);
    error OrderAlreadyFunded(bytes32 orderId, Status status);
    error BadQuote(address signer);
    error LinkAlreadyPaid(bytes32 linkId, bytes32 orderId);
    error NotHeld(bytes32 orderId, Status status);
    error NotReleased(bytes32 orderId, Status status);
    error AfterDeliverBy(uint256 nowTime, uint256 deliverBy);
    error BeforeDeliverBy(uint256 nowTime, uint256 deliverBy);
    error AfterRefundBy(uint256 nowTime, uint256 refundBy);
    error OverRefund(bytes32 orderId, uint256 refundedSoFar, uint256 amount, uint256 orderAmount);
    error NotAllowances(address caller);
    error NotFulfillerOrRefunder(address caller);
    error BadWindows();
    error RefAlreadyUsed(bytes32 ref);

    struct Windows {
        uint32 minDeliverWindow;
        uint32 maxDeliverWindow;
        uint32 refundWindow;
    }

    constructor(Setup memory s, address allowances, Windows memory w) HeldMoney(s) EIP712("Uchi BillEscrow", "1") {
        if (allowances == address(0)) revert ZeroAddress();
        if (w.minDeliverWindow == 0 || w.minDeliverWindow > w.maxDeliverWindow) revert BadWindows();
        ALLOWANCES = allowances;
        MIN_DELIVER_WINDOW = w.minDeliverWindow;
        MAX_DELIVER_WINDOW = w.maxDeliverWindow;
        REFUND_WINDOW = w.refundWindow;
    }

    // ------------------------------------------------------------------ views

    /// @notice The order id: the EIP-712 hash of the terms on this contract's domain. Quotes sign it; a token
    /// authorization uses it as its nonce.
    function hashOrder(Order calldata o) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    ORDER_TYPEHASH,
                    o.payer,
                    o.amount,
                    o.payBy,
                    o.deliverWindow,
                    o.recipientHash,
                    o.billHash,
                    o.linkId,
                    o.salt
                )
            )
        );
    }

    /// @notice The last moment a delivered bill can be refunded from the reserve.
    function refundByOf(bytes32 orderId) external view returns (uint256) {
        OrderState storage s = orders[orderId];
        return s.deliverBy == 0 ? 0 : uint256(s.deliverBy) + REFUND_WINDOW;
    }

    // ------------------------------------------------------------------ funding

    /// @notice Pays an order from the caller's own balance (the caller approved this contract). A passkey account
    /// does this in one batch: approve, then fund.
    function fundBySender(Order calldata o, bytes calldata quoteSig) external nonReentrant returns (bytes32 orderId) {
        orderId = _open(o, quoteSig, msg.sender, Method.Sender, bytes32(0));
        _pullExact(msg.sender, o.amount);
    }

    /// @notice Pays an order with a tUSD8 `ReceiveWithAuthorization` the payer signed (any wallet, or a passkey
    /// account through ERC-1271). Its nonce is the order id and it is valid until `payBy`, so one signature pays
    /// this order once and nothing else. Anyone may submit it; the money can only come from `from`.
    function fundWithAuthorization(Order calldata o, bytes calldata quoteSig, address from, bytes calldata authSig)
        external
        nonReentrant
        returns (bytes32 orderId)
    {
        orderId = _open(o, quoteSig, from, Method.Authorization, bytes32(0));
        uint256 before = TOKEN.balanceOf(address(this));
        IERC3009(address(TOKEN)).receiveWithAuthorization(from, address(this), o.amount, 0, o.payBy, orderId, authSig);
        _checkReceived(before, o.amount);
    }

    /// @notice Pays an order through an allowance. Only `Allowances` calls this, after checking every rule of the
    /// allowance and moving the account's money to itself; this contract then pulls it.
    function fundFromAllowance(Order calldata o, bytes calldata quoteSig, address account, bytes32 allowanceId)
        external
        nonReentrant
        returns (bytes32 orderId)
    {
        if (msg.sender != ALLOWANCES) revert NotAllowances(msg.sender);
        orderId = _open(o, quoteSig, account, Method.Allowance, allowanceId);
        _pullExact(ALLOWANCES, o.amount);
    }

    // ------------------------------------------------------------------ after funding

    /// @notice The biller delivered: the money goes on to the settlement address. Refused from `deliverBy`.
    /// @param proofHash keccak256 of the biller's reference, the token or PIN, and a salt printed on the receipt.
    function release(bytes32 orderId, bytes32 proofHash) external nonReentrant onlyRole(FULFILLER_ROLE) {
        OrderState storage s = orders[orderId];
        if (s.status != Status.Held) revert NotHeld(orderId, s.status);
        if (block.timestamp >= s.deliverBy) revert AfterDeliverBy(block.timestamp, s.deliverBy);
        s.status = Status.Released;
        uint256 amount = s.amount;
        emit OrderReleased(orderId, proofHash, amount);
        _settle(s.payer, amount);
    }

    /// @notice The bill failed: the money goes back to the payer now. Works while paused.
    function refund(bytes32 orderId, RefundReason reason) external nonReentrant {
        _onlyFulfillerOrRefunder();
        OrderState storage s = orders[orderId];
        if (s.status != Status.Held) revert NotHeld(orderId, s.status);
        s.status = Status.Refunded;
        _freeLink(s.linkId, orderId);
        uint256 amount = s.amount;
        address payer = s.payer;
        emit OrderRefunded(orderId, payer, amount, reason);
        _giveBack(payer, amount);
        _credit(s.allowanceId, orderId, amount);
    }

    /// @notice Nobody delivered by `deliverBy`: anyone may send the money back to the payer. Works while paused.
    function refundExpired(bytes32 orderId) external nonReentrant {
        OrderState storage s = orders[orderId];
        if (s.status != Status.Held) revert NotHeld(orderId, s.status);
        if (block.timestamp < s.deliverBy) revert BeforeDeliverBy(block.timestamp, s.deliverBy);
        s.status = Status.Reclaimed;
        _freeLink(s.linkId, orderId);
        uint256 amount = s.amount;
        address payer = s.payer;
        emit OrderReclaimed(orderId, payer, msg.sender, amount);
        _giveBack(payer, amount);
        _credit(s.allowanceId, orderId, amount);
    }

    /// @notice A delivered bill turned out not to work (the token did not load): pays the payer back from the
    /// reserve, in parts if needed, never more than the order in all, until `deliverBy + REFUND_WINDOW`.
    function refundDelivered(bytes32 orderId, uint128 amount, bytes32 ref) external nonReentrant {
        _onlyFulfillerOrRefunder();
        if (amount == 0) revert ZeroAmount();
        if (refundRefUsed[ref]) revert RefAlreadyUsed(ref);
        refundRefUsed[ref] = true;
        OrderState storage s = orders[orderId];
        if (s.status != Status.Released) revert NotReleased(orderId, s.status);
        uint256 refundBy = uint256(s.deliverBy) + REFUND_WINDOW;
        if (block.timestamp >= refundBy) revert AfterRefundBy(block.timestamp, refundBy);
        uint256 total = uint256(s.refundedAfterDelivery) + amount;
        if (total > s.amount) revert OverRefund(orderId, s.refundedAfterDelivery, amount, s.amount);
        s.refundedAfterDelivery = uint128(total);
        address payer = s.payer;
        emit DeliveredOrderRefunded(orderId, payer, amount, total);
        _payFromReserve(payer, amount);
        _credit(s.allowanceId, orderId, amount);
    }

    // ------------------------------------------------------------------ internals

    function _open(Order calldata o, bytes calldata quoteSig, address payer, Method method, bytes32 allowanceId)
        private
        returns (bytes32 orderId)
    {
        if (block.timestamp >= o.payBy) revert AfterPayBy(block.timestamp, o.payBy);
        if (o.deliverWindow < MIN_DELIVER_WINDOW || o.deliverWindow > MAX_DELIVER_WINDOW) {
            revert DeliverWindowOutOfRange(o.deliverWindow, MIN_DELIVER_WINDOW, MAX_DELIVER_WINDOW);
        }
        if (payer == address(0)) revert ZeroAddress();
        if (o.payer != address(0) && o.payer != payer) revert WrongPayer(payer, o.payer);

        orderId = hashOrder(o);
        OrderState storage s = orders[orderId];
        if (s.status != Status.None) revert OrderAlreadyFunded(orderId, s.status);

        (address quoter, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(orderId, quoteSig);
        if (err != ECDSA.RecoverError.NoError || !hasRole(QUOTER_ROLE, quoter)) revert BadQuote(quoter);

        if (o.linkId != bytes32(0)) {
            bytes32 live = liveOrderOfLink[o.linkId];
            if (live != bytes32(0)) revert LinkAlreadyPaid(o.linkId, live);
            liveOrderOfLink[o.linkId] = orderId;
        }

        uint48 deliverBy = uint48(block.timestamp + o.deliverWindow);
        s.payer = payer;
        s.deliverBy = deliverBy;
        s.status = Status.Held;
        s.method = method;
        s.amount = o.amount;
        s.linkId = o.linkId;
        s.allowanceId = allowanceId;

        _countIn(payer, o.amount);
        emit OrderFunded(orderId, payer, o.linkId, o.recipientHash, o.amount, deliverBy, method, allowanceId);
    }

    function _freeLink(bytes32 linkId, bytes32 orderId) private {
        if (linkId != bytes32(0) && liveOrderOfLink[linkId] == orderId) delete liveOrderOfLink[linkId];
    }

    function _credit(bytes32 allowanceId, bytes32 orderId, uint256 amount) private {
        if (allowanceId != bytes32(0)) IAllowances(ALLOWANCES).credit(orderId, amount);
    }

    function _onlyFulfillerOrRefunder() private view {
        if (!hasRole(FULFILLER_ROLE, msg.sender) && !hasRole(REFUNDER_ROLE, msg.sender)) {
            revert NotFulfillerOrRefunder(msg.sender);
        }
    }
}
