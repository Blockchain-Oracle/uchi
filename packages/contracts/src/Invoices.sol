// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {IERC3009} from "./interfaces/IERC3009.sol";

/// @title Invoices
/// @notice Pays a person's invoice. The invoice is signed by its issuer (a passkey account through ERC-1271, or any
/// wallet), and this contract checks that signature before any money moves, so nobody, Uchi's own servers included,
/// can change who gets paid or how much. One invoice is paid once, by anyone but its issuer; a cancelled one, or one
/// from before its issuer's last `bumpEpoch`, can't be paid at all. The money goes straight to the issuer in the same
/// transaction: nothing is held here.
/// @dev No owner, no roles, no pause. An invoice's id is its EIP-712 hash on this contract's domain. What the paper
/// shows (number, lines, names, dates, note) is committed in `contentHash`; the amount is signed in the clear.
contract Invoices is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Invoice {
        address issuer;
        uint128 amount;
        bytes32 contentHash;
        uint48 issuedAt;
        uint48 dueAt;
        /// @notice The invoice this one corrects (0 for none): once this one is published or paid, that one is
        /// cancelled, and this one can't be paid if that one was.
        bytes32 replaces;
        uint64 epoch;
        bytes32 salt;
    }

    enum Status {
        Open,
        Paid,
        Cancelled,
        Stale
    }

    bytes32 public constant INVOICE_TYPEHASH = keccak256(
        "Invoice(address issuer,uint128 amount,bytes32 contentHash,uint48 issuedAt,uint48 dueAt,bytes32 replaces,uint64 epoch,bytes32 salt)"
    );

    /// @notice The only token paid (tUSD8 on Aevum).
    IERC20 public immutable TOKEN;

    /// @notice Who paid each invoice, or 0. Shared by every way to pay, so an invoice is paid once.
    mapping(bytes32 id => address payer) public paidBy;
    /// @notice Invoices each issuer cancelled. Keyed by the issuer, so nobody can cancel someone else's invoice.
    mapping(address issuer => mapping(bytes32 id => bool)) public cancelled;
    /// @notice Each issuer's current epoch: invoices signed for an older one can't be paid.
    mapping(address issuer => uint64) public epochOf;
    /// @notice The one corrected copy that replaced each invoice, or 0. A second, different copy of the same invoice
    /// is refused: a correction of a correction replaces the latest copy.
    mapping(address issuer => mapping(bytes32 id => bytes32 successor)) public successorOf;

    event InvoicePaid(bytes32 indexed id, address indexed issuer, address indexed payer, uint256 amount);
    event InvoiceCancelled(bytes32 indexed id, address indexed issuer, bytes32 replacedBy);
    event InvoicePublished(bytes32 indexed id, address indexed issuer, bytes32 replaces);
    event EpochBumped(address indexed issuer, uint64 epoch);

    error ZeroAddress();
    error ZeroAmount();
    error BadSignature(bytes32 id);
    error AlreadyPaid(bytes32 id, address payer);
    error Cancelled(bytes32 id);
    error StaleEpoch(bytes32 id, uint64 signed, uint64 current);
    error OwnInvoice(bytes32 id);
    error ReplacesItself(bytes32 id);
    error AlreadyReplaced(bytes32 id, bytes32 successor);
    error ShortReceipt(uint256 received, uint256 expected);

    constructor(IERC20 token) EIP712("Uchi Invoices", "1") {
        if (address(token) == address(0)) revert ZeroAddress();
        TOKEN = token;
    }

    // ------------------------------------------------------------------ reading

    /// @notice The invoice's id: its EIP-712 hash on this contract's domain (what the issuer signs).
    function idOf(Invoice calldata inv) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    INVOICE_TYPEHASH,
                    inv.issuer,
                    inv.amount,
                    inv.contentHash,
                    inv.issuedAt,
                    inv.dueAt,
                    inv.replaces,
                    inv.epoch,
                    inv.salt
                )
            )
        );
    }

    /// @notice The domain separator, for wallets and for the issuer's nested signature.
    function DOMAIN_SEPARATOR() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    /// @notice What a payer's page checks before showing Pay: the id, whether the issuer signed it, and where it stands.
    function check(Invoice calldata inv, bytes calldata issuerSig)
        external
        view
        returns (bytes32 id, bool signed, Status status, address payer)
    {
        id = idOf(inv);
        signed = inv.issuer != address(0) && SignatureChecker.isValidSignatureNowCalldata(inv.issuer, id, issuerSig);
        payer = paidBy[id];
        if (payer != address(0)) status = Status.Paid;
        else if (cancelled[inv.issuer][id]) status = Status.Cancelled;
        else if (inv.epoch != epochOf[inv.issuer]) status = Status.Stale;
        else status = Status.Open;
    }

    // ------------------------------------------------------------------ paying

    /// @notice Pays an invoice from the caller's own balance (the caller approved this contract for the amount). A
    /// passkey account does this in one batch: approve, then pay.
    function pay(Invoice calldata inv, bytes calldata issuerSig) external nonReentrant returns (bytes32 id) {
        id = _open(inv, issuerSig, msg.sender);
        uint256 before = TOKEN.balanceOf(address(this));
        TOKEN.safeTransferFrom(msg.sender, address(this), inv.amount);
        _forward(inv.issuer, before, inv.amount);
    }

    /// @notice Pays an invoice with a tUSD8 `ReceiveWithAuthorization` the payer signed (any wallet, or a passkey
    /// account through ERC-1271): to this contract, for exactly the amount, its nonce the invoice's id, so the
    /// signature pays this invoice and nothing else. Anyone may submit it; the money can only come from `from`.
    function payWithAuthorization(
        Invoice calldata inv,
        bytes calldata issuerSig,
        address from,
        uint256 validBefore,
        bytes calldata authSig
    ) external nonReentrant returns (bytes32 id) {
        id = _open(inv, issuerSig, from);
        uint256 before = TOKEN.balanceOf(address(this));
        IERC3009(address(TOKEN)).receiveWithAuthorization(from, address(this), inv.amount, 0, validBefore, id, authSig);
        _forward(inv.issuer, before, inv.amount);
    }

    // ------------------------------------------------------------------ the issuer

    /// @notice Cancels one of the caller's own invoices. Refused once it is paid; whichever is mined first wins.
    function cancel(bytes32 id) external {
        address payer = paidBy[id];
        if (payer != address(0)) revert AlreadyPaid(id, payer);
        if (cancelled[msg.sender][id]) return;
        cancelled[msg.sender][id] = true;
        emit InvoiceCancelled(id, msg.sender, bytes32(0));
    }

    /// @notice Puts a signed invoice on chain before anyone pays it. Used for a corrected copy: the old invoice it
    /// `replaces` is cancelled in this same call, by the issuer's one signature on the copy. Anyone may submit it.
    function publish(Invoice calldata inv, bytes calldata issuerSig) external returns (bytes32 id) {
        id = _checked(inv, issuerSig);
        if (inv.replaces != bytes32(0)) _replace(inv.issuer, inv.replaces, id);
        emit InvoicePublished(id, inv.issuer, inv.replaces);
    }

    /// @notice Cancels every invoice the caller has signed so far, at once (an account being deleted).
    function bumpEpoch() external returns (uint64 epoch) {
        epoch = ++epochOf[msg.sender];
        emit EpochBumped(msg.sender, epoch);
    }

    // ------------------------------------------------------------------ internals

    function _open(Invoice calldata inv, bytes calldata issuerSig, address payer) private returns (bytes32 id) {
        if (payer == address(0)) revert ZeroAddress();
        id = _checked(inv, issuerSig);
        if (payer == inv.issuer) revert OwnInvoice(id);
        if (inv.replaces != bytes32(0)) _replace(inv.issuer, inv.replaces, id);
        paidBy[id] = payer;
        emit InvoicePaid(id, inv.issuer, payer, inv.amount);
    }

    /// @dev Everything that makes an invoice payable now, except who pays.
    function _checked(Invoice calldata inv, bytes calldata issuerSig) private view returns (bytes32 id) {
        if (inv.issuer == address(0)) revert ZeroAddress();
        if (inv.amount == 0) revert ZeroAmount();
        id = idOf(inv);
        if (inv.replaces == id) revert ReplacesItself(id);
        address payer = paidBy[id];
        if (payer != address(0)) revert AlreadyPaid(id, payer);
        if (cancelled[inv.issuer][id]) revert Cancelled(id);
        uint64 current = epochOf[inv.issuer];
        if (inv.epoch != current) revert StaleEpoch(id, inv.epoch, current);
        if (!SignatureChecker.isValidSignatureNowCalldata(inv.issuer, id, issuerSig)) revert BadSignature(id);
    }

    /// @dev The issuer signed a copy that replaces `old`: `old` can no longer be paid, and this copy is its one
    /// successor. If `old` was already paid, the copy can't be published or paid (the client would pay twice).
    function _replace(address issuer, bytes32 old, bytes32 id) private {
        address payer = paidBy[old];
        if (payer != address(0)) revert AlreadyPaid(old, payer);
        bytes32 successor = successorOf[issuer][old];
        if (successor == id) return; // published already: paying it, or publishing it again, is fine
        if (successor != bytes32(0)) revert AlreadyReplaced(old, successor);
        successorOf[issuer][old] = id;
        cancelled[issuer][old] = true;
        emit InvoiceCancelled(old, issuer, id);
    }

    /// @dev Exactly the amount arrived, and all of it goes on to the issuer now.
    function _forward(address issuer, uint256 before, uint256 amount) private {
        uint256 received = TOKEN.balanceOf(address(this)) - before;
        if (received != amount) revert ShortReceipt(received, amount);
        TOKEN.safeTransfer(issuer, amount);
    }
}
