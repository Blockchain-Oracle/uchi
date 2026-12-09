// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {CommonBase} from "forge-std/Base.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Allowances} from "../src/Allowances.sol";
import {BillEscrow} from "../src/BillEscrow.sol";
import {BillPaymaster} from "../src/BillPaymaster.sol";
import {CardHolds} from "../src/CardHolds.sol";
import {HeldMoney} from "../src/HeldMoney.sol";
import {BillAccountFactory} from "../src/account/BillAccountFactory.sol";
import {IBillEscrow} from "../src/interfaces/IBillEscrow.sol";
import {ICardHolds} from "../src/interfaces/ICardHolds.sol";

/// @dev Deploys Uchi's contracts in one order, used by the tests and by the deploy script alike. `Allowances` needs
/// the escrows' addresses and the escrows need its address, all immutable: so `Allowances` goes first, given the
/// addresses the next two creations from the same creator will get, and the deploy checks they did.
abstract contract UchiDeploy is CommonBase {
    struct Ceilings {
        uint256 maxItem;
        uint256 maxHeldPerAccount;
        uint256 maxHeldTotal;
        uint256 maxSettledPerDay;
    }

    struct Params {
        IERC20 token;
        address settlement;
        address reserve;
        address admin;
        Ceilings billCeilings;
        HeldMoney.Limits billLimits;
        BillEscrow.Windows billWindows;
        Ceilings cardCeilings;
        HeldMoney.Limits cardLimits;
        CardHolds.Windows cardWindows;
        address paymasterSigner;
        uint256 paymasterMaxCostPerOp;
    }

    struct Deployed {
        Allowances allowances;
        BillEscrow escrow;
        CardHolds holds;
        BillAccountFactory factory;
        BillPaymaster paymaster;
    }

    error AddressPredictionFailed(address expected, address actual);

    /// @param creator The address whose `new` calls create the contracts (the broadcaster, or the test contract).
    function _deployUchi(Params memory p, address creator) internal returns (Deployed memory d) {
        d = _deployMoney(p, creator);
        d.factory = new BillAccountFactory();
        d.paymaster = new BillPaymaster(p.paymasterSigner, p.admin, p.paymasterMaxCostPerOp);
    }

    /// @dev The three contracts that hold and move money, alone: a redeploy of these keeps people's accounts (the
    /// factory) and the paymaster where they are.
    function _deployMoney(Params memory p, address creator) internal returns (Deployed memory d) {
        uint64 nonce = vm.getNonce(creator);
        address escrowAt = vm.computeCreateAddress(creator, nonce + 1);
        address holdsAt = vm.computeCreateAddress(creator, nonce + 2);

        d.allowances = new Allowances(p.token, IBillEscrow(escrowAt), ICardHolds(holdsAt));
        d.escrow = new BillEscrow(
            _setup(p, p.billCeilings, p.billLimits), address(d.allowances), p.billWindows
        );
        d.holds = new CardHolds(_setup(p, p.cardCeilings, p.cardLimits), address(d.allowances), p.cardWindows);
        if (address(d.escrow) != escrowAt) revert AddressPredictionFailed(escrowAt, address(d.escrow));
        if (address(d.holds) != holdsAt) revert AddressPredictionFailed(holdsAt, address(d.holds));
    }

    function _setup(Params memory p, Ceilings memory c, HeldMoney.Limits memory l)
        private
        pure
        returns (HeldMoney.Setup memory)
    {
        return HeldMoney.Setup({
            token: p.token,
            settlement: p.settlement,
            reserve: p.reserve,
            admin: p.admin,
            maxItemCeiling: c.maxItem,
            maxHeldPerAccountCeiling: c.maxHeldPerAccount,
            maxHeldTotalCeiling: c.maxHeldTotal,
            maxSettledPerDayCeiling: c.maxSettledPerDay,
            limits: l
        });
    }
}
