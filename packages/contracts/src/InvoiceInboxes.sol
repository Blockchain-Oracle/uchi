// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Invoices} from "./Invoices.sol";

/// @title InvoiceInbox
/// @notice Pays one Uchi invoice with plain tUSD8 sent to the invoice's own address, from any wallet or an exchange,
/// with nothing to connect, sign or sign in to.
/// @dev One inbox per invoice id, made by `InvoiceInboxes` with CREATE2, so its address is known (printed on the PDF,
/// shown as a QR) before it exists; until it is used the address holds no code, so any plain transfer lands. The money
/// that arrives has one use and one place to go, and anyone may trigger either:
///   1. `pay` pays THIS invoice through `Invoices`, which checks the issuer's signature first exactly as for any other
///      way to pay, and sends anything above the total straight on to the issuer;
///   2. once the invoice can no longer be paid (paid another way, cancelled, replaced by a corrected copy, or its
///      issuer's epoch moved on), `sweep` sends whatever arrived to the issuer.
/// So a transfer can only ever pay the invoice or reach the person who signed it. Nobody, Uchi included, can send it
/// anywhere else. No owner, not upgradeable.
contract InvoiceInbox {
    using SafeERC20 for IERC20;

    Invoices public immutable INVOICES;
    IERC20 public immutable TOKEN;
    /// @notice The one invoice this inbox pays: its EIP-712 id on `INVOICES`.
    bytes32 public immutable INVOICE_ID;

    event InboxPaid(bytes32 indexed invoiceId, address indexed issuer, uint256 amount, uint256 extra);
    event InboxSwept(bytes32 indexed invoiceId, address indexed issuer, uint256 amount);

    error WrongInvoice(bytes32 expected, bytes32 given);
    error StillPayable(bytes32 id);

    constructor(Invoices invoices, bytes32 invoiceId) {
        INVOICES = invoices;
        TOKEN = invoices.TOKEN();
        INVOICE_ID = invoiceId;
    }

    /// @dev Coin sent here by mistake is accepted, and goes to the issuer with the next `pay` or `sweep`.
    receive() external payable {}

    /// @notice Pays this inbox's invoice with the total out of what it holds; anything above it goes to the issuer.
    /// Reverts while less than the total has arrived, and whenever `Invoices` refuses (already paid, cancelled, a bad
    /// signature), leaving the money here for `sweep`.
    function pay(Invoices.Invoice calldata inv, bytes calldata issuerSig) external {
        _mine(inv);
        TOKEN.forceApprove(address(INVOICES), inv.amount);
        INVOICES.pay(inv, issuerSig);
        uint256 extra = _toIssuer(inv.issuer);
        emit InboxPaid(INVOICE_ID, inv.issuer, inv.amount, extra);
    }

    /// @notice Sends everything here to the issuer, once the invoice can't be paid any more.
    function sweep(Invoices.Invoice calldata inv) external {
        _mine(inv);
        if (_payable(inv)) revert StillPayable(INVOICE_ID);
        emit InboxSwept(INVOICE_ID, inv.issuer, _toIssuer(inv.issuer));
    }

    /// @notice Any other token sent here by mistake goes to the issuer, at any time.
    function sweepToken(Invoices.Invoice calldata inv, IERC20 token) external {
        _mine(inv);
        if (address(token) == address(TOKEN)) revert StillPayable(INVOICE_ID);
        uint256 amount = token.balanceOf(address(this));
        if (amount > 0) token.safeTransfer(inv.issuer, amount);
    }

    /// @dev Whether `Invoices` could still take a payment for this invoice: not paid, not cancelled, its issuer's epoch
    /// not moved past it, and, for a corrected copy, the copy it replaces neither paid nor replaced by another copy.
    /// (A revoked signature or a passkey removed from the issuer's account needs the issuer to cancel it.)
    function _payable(Invoices.Invoice calldata inv) private view returns (bool) {
        if (INVOICES.paidBy(INVOICE_ID) != address(0)) return false;
        if (INVOICES.cancelled(inv.issuer, INVOICE_ID)) return false;
        if (INVOICES.epochOf(inv.issuer) > inv.epoch) return false;
        if (inv.replaces != bytes32(0)) {
            if (INVOICES.paidBy(inv.replaces) != address(0)) return false;
            bytes32 next = INVOICES.successorOf(inv.issuer, inv.replaces);
            if (next != bytes32(0) && next != INVOICE_ID) return false;
        }
        return true;
    }

    /// @dev The invoice given is this inbox's own (its id commits to the issuer, the amount and everything else).
    function _mine(Invoices.Invoice calldata inv) private view {
        bytes32 id = INVOICES.idOf(inv);
        if (id != INVOICE_ID) revert WrongInvoice(INVOICE_ID, id);
    }

    /// @dev Every tUSD8 here, and any coin, to the issuer. A coin the issuer can't take stays for a later call.
    function _toIssuer(address issuer) private returns (uint256 amount) {
        amount = TOKEN.balanceOf(address(this));
        if (amount > 0) TOKEN.safeTransfer(issuer, amount);
        uint256 coin = address(this).balance;
        if (coin > 0) {
            (bool ok,) = payable(issuer).call{value: coin}("");
            ok; // best effort: tUSD8 is what an invoice is paid in
        }
    }
}

/// @title InvoiceInboxes
/// @notice Gives every invoice its own address to pay by plain transfer, and makes the inbox there on first use.
/// `inboxOf` answers before anything is deployed; `pay` and `sweep` create the inbox and act in one transaction.
/// Anyone may call them: the inbox's own rules decide where money can go.
contract InvoiceInboxes {
    Invoices public immutable INVOICES;

    event InboxCreated(bytes32 indexed invoiceId, address inbox);

    constructor(Invoices invoices) {
        INVOICES = invoices;
    }

    /// @notice The address to send an invoice's total to, whether or not its inbox exists yet.
    function inboxOf(bytes32 invoiceId) public view returns (address) {
        bytes32 hash = keccak256(abi.encodePacked(bytes1(0xff), address(this), invoiceId, keccak256(_initCode(invoiceId))));
        return address(uint160(uint256(hash)));
    }

    /// @notice Makes the invoice's inbox if it isn't there yet.
    function deploy(bytes32 invoiceId) public returns (InvoiceInbox inbox) {
        address at = inboxOf(invoiceId);
        if (at.code.length > 0) return InvoiceInbox(payable(at));
        inbox = new InvoiceInbox{salt: invoiceId}(INVOICES, invoiceId);
        emit InboxCreated(invoiceId, address(inbox));
    }

    /// @notice Pays an invoice with what was sent to its address.
    function pay(Invoices.Invoice calldata inv, bytes calldata issuerSig) external returns (InvoiceInbox inbox) {
        inbox = deploy(INVOICES.idOf(inv));
        inbox.pay(inv, issuerSig);
    }

    /// @notice Sends what was sent to an invoice's address to its issuer, once it can't be paid any more.
    function sweep(Invoices.Invoice calldata inv) external returns (InvoiceInbox inbox) {
        inbox = deploy(INVOICES.idOf(inv));
        inbox.sweep(inv);
    }

    function _initCode(bytes32 invoiceId) private view returns (bytes memory) {
        return abi.encodePacked(type(InvoiceInbox).creationCode, abi.encode(INVOICES, invoiceId));
    }
}
