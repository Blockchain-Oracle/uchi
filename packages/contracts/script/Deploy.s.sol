// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BillEscrow} from "../src/BillEscrow.sol";
import {CardHolds} from "../src/CardHolds.sol";
import {HeldMoney} from "../src/HeldMoney.sol";
import {InvoiceInboxes} from "../src/InvoiceInboxes.sol";
import {Invoices} from "../src/Invoices.sol";
import {UchiDeploy} from "./UchiDeploy.sol";

/// @dev Deploys Uchi on Aevum testnet. Run through `scripts/deploy.ts`, which writes `deploy/params.json` from
/// packages/config and passes the keys in the environment (never on the command line, never printed):
///   UCHI_DEPLOYER_KEY  deploys, holds the admin role, grants the roles, funds the paymaster and the reserve's gas
///   UCHI_RESERVE_KEY   the refund reserve (the settlement key on testnet): approves both escrows for a bounded amount
///   UCHI_KEEP_ACCOUNTS "1" redeploys only Allowances, BillEscrow and CardHolds (accounts and the paymaster stay)
///   UCHI_ONLY_INVOICES "1" deploys only Invoices (ownerless: it needs nothing but the token) and its inboxes; every
///                      run deploys both
///   UCHI_ONLY_INBOXES  "1" deploys only InvoiceInboxes, for the Invoices at UCHI_INVOICES (ownerless too)
contract Deploy is Script, UchiDeploy {
    function run() external returns (Deployed memory d) {
        string memory json = vm.readFile("deploy/params.json");
        uint256 deployerKey = vm.envUint("UCHI_DEPLOYER_KEY");
        uint256 reserveKey = vm.envUint("UCHI_RESERVE_KEY");
        address deployer = vm.addr(deployerKey);
        Params memory p = _read(json);
        require(p.admin == deployer, "admin must be the deployer key");
        require(p.reserve == vm.addr(reserveKey), "reserve key does not match params");

        if (vm.envOr("UCHI_ONLY_INBOXES", uint256(0)) == 1) {
            Invoices invoices = Invoices(vm.envAddress("UCHI_INVOICES"));
            require(address(invoices.TOKEN()) == address(p.token), "Invoices pays another token");
            vm.startBroadcast(deployerKey);
            InvoiceInboxes inboxes = new InvoiceInboxes(invoices);
            vm.stopBroadcast();
            console.log("InvoiceInboxes", address(inboxes));
            return d;
        }
        if (vm.envOr("UCHI_ONLY_INVOICES", uint256(0)) == 1) {
            vm.startBroadcast(deployerKey);
            Invoices only = new Invoices(p.token);
            InvoiceInboxes onlyInboxes = new InvoiceInboxes(only);
            vm.stopBroadcast();
            console.log("Invoices", address(only));
            console.log("InvoiceInboxes", address(onlyInboxes));
            return d;
        }
        bool keepAccounts = vm.envOr("UCHI_KEEP_ACCOUNTS", uint256(0)) == 1;
        vm.startBroadcast(deployerKey);
        Invoices invoicesAll = new Invoices(p.token);
        console.log("Invoices", address(invoicesAll));
        console.log("InvoiceInboxes", address(new InvoiceInboxes(invoicesAll)));
        d = keepAccounts ? _deployMoney(p, deployer) : _deployUchi(p, deployer);
        _grant(d, json);
        if (!keepAccounts) d.paymaster.deposit{value: vm.parseJsonUint(json, ".paymasterDepositWei")}();
        uint256 reserveGas = vm.parseJsonUint(json, ".reserveGasWei");
        if (p.reserve.balance < reserveGas) payable(p.reserve).transfer(reserveGas - p.reserve.balance);
        vm.stopBroadcast();

        uint256 approval = vm.parseJsonUint(json, ".reserveApproval");
        vm.startBroadcast(reserveKey);
        p.token.approve(address(d.escrow), approval);
        p.token.approve(address(d.holds), approval);
        vm.stopBroadcast();

        console.log("Allowances", address(d.allowances));
        console.log("BillEscrow", address(d.escrow));
        console.log("CardHolds", address(d.holds));
        if (keepAccounts) return d;
        console.log("BillAccountFactory", address(d.factory));
        console.log("BillAccount implementation", address(d.factory.IMPLEMENTATION()));
        console.log("BillPaymaster", address(d.paymaster));
    }

    function _grant(Deployed memory d, string memory json) private {
        BillEscrow e = d.escrow;
        CardHolds h = d.holds;
        e.grantRole(e.QUOTER_ROLE(), vm.parseJsonAddress(json, ".roles.quoter"));
        e.grantRole(e.FULFILLER_ROLE(), vm.parseJsonAddress(json, ".roles.fulfiller"));
        e.grantRole(e.REFUNDER_ROLE(), vm.parseJsonAddress(json, ".roles.refunder"));
        e.grantRole(e.PAUSER_ROLE(), vm.parseJsonAddress(json, ".roles.pauser"));
        h.grantRole(h.SETTLER_ROLE(), vm.parseJsonAddress(json, ".roles.cardSettler"));
        h.grantRole(h.REFUNDER_ROLE(), vm.parseJsonAddress(json, ".roles.refunder"));
        h.grantRole(h.PAUSER_ROLE(), vm.parseJsonAddress(json, ".roles.pauser"));
    }

    function _read(string memory json) private pure returns (Params memory p) {
        p.token = IERC20(vm.parseJsonAddress(json, ".token"));
        p.settlement = vm.parseJsonAddress(json, ".settlement");
        p.reserve = vm.parseJsonAddress(json, ".reserve");
        p.admin = vm.parseJsonAddress(json, ".admin");
        p.billCeilings = _ceilings(json, ".billCeilings");
        p.billLimits = _limits(json, ".billLimits");
        p.billWindows = BillEscrow.Windows(
            uint32(vm.parseJsonUint(json, ".billWindows.minDeliver")),
            uint32(vm.parseJsonUint(json, ".billWindows.maxDeliver")),
            uint32(vm.parseJsonUint(json, ".billWindows.refund"))
        );
        p.cardCeilings = _ceilings(json, ".cardCeilings");
        p.cardLimits = _limits(json, ".cardLimits");
        p.cardWindows = CardHolds.Windows(
            uint32(vm.parseJsonUint(json, ".cardWindows.minHoldLife")),
            uint32(vm.parseJsonUint(json, ".cardWindows.maxHoldLife")),
            uint32(vm.parseJsonUint(json, ".cardWindows.refund"))
        );
        p.paymasterSigner = vm.parseJsonAddress(json, ".paymasterSigner");
        p.paymasterMaxCostPerOp = vm.parseJsonUint(json, ".paymasterMaxCostPerOpWei");
    }

    function _ceilings(string memory json, string memory key) private pure returns (Ceilings memory c) {
        c.maxItem = vm.parseJsonUint(json, string.concat(key, ".maxItem"));
        c.maxHeldPerAccount = vm.parseJsonUint(json, string.concat(key, ".maxHeldPerAccount"));
        c.maxHeldTotal = vm.parseJsonUint(json, string.concat(key, ".maxHeldTotal"));
        c.maxSettledPerDay = vm.parseJsonUint(json, string.concat(key, ".maxSettledPerDay"));
    }

    function _limits(string memory json, string memory key) private pure returns (HeldMoney.Limits memory l) {
        Ceilings memory c = _ceilings(json, key);
        l = HeldMoney.Limits(
            uint128(c.maxItem), uint128(c.maxHeldPerAccount), uint128(c.maxHeldTotal), uint128(c.maxSettledPerDay)
        );
    }
}
