# Uchi

Pay the bills back home (light, airtime, data, TV and exam PINs) in digital dollars. See whose meter it is before you pay; the money waits on chain until the bill arrives, or comes back by itself. Family abroad, an AI app or a schedule can pay it too.

Built on [Aevum testnet](https://explorer-test.qday.info) for the QDay Aevum Builder Challenge #1. Live at [uchipay.xyz](https://uchipay.xyz).

## Run it

Needs Node 24 and pnpm 11 (through Corepack).

```bash
pnpm install
pnpm dev        # web on http://localhost:3300
pnpm run ci     # lint, the words check, types and build
```

## Contracts on Aevum testnet

Deployed 9 Dec 2026 from block 5,298,892 by Uchi's deployer, verified on the explorer. Shanghai EVM, solc 0.8.30, OpenZeppelin 5.7 with its `mcopy` calls replaced ([CREDITS.md](CREDITS.md)). Addresses also live in [`packages/config/src/deployments.ts`](packages/config/src/deployments.ts).

| Contract                     | What it does                                                                                                    | Address                                                                                             | Created in                                                                                                             |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Allowances                   | The limits a person signs once: a cap per period, most per spend, which bills, which kinds of shop, an end date | [`0xC6ad…8f17`](https://explorer-test.qday.info/address/0xC6ad828b818b79f2F6082FE723B65e5059FA8f17) | [`0x1ace873c…`](https://explorer-test.qday.info/tx/0x1ace873c9d1fa7e650cec044370f55faa246cdc0cd822749af30144037d4adc8) |
| BillEscrow                   | Holds a bill's money until the biller delivers (then settlement) or sends it back                               | [`0xEA87…B276`](https://explorer-test.qday.info/address/0xEA870E9982597E6313A85513aa51fB9Fa79dB276) | [`0xaa338de9…`](https://explorer-test.qday.info/tx/0xaa338de96cae1c16b4a774e91ec6398f6717d569a7c9d48b9c8f627645da7458) |
| CardHolds                    | Holds each card purchase on chain before the issuer hears yes; charges, returns, refunds, what is owed          | [`0x4Cea…3e3D`](https://explorer-test.qday.info/address/0x4Cea343c72A3e48B18d165c337e5691CcF3d3e3D) | [`0x1993a2a6…`](https://explorer-test.qday.info/tx/0x1993a2a6c58567308486c754148cfbf7b317ea61c80f3271f3d2336002472353) |
| BillAccountFactory           | Makes each person's passkey account (one call creates and sets the first passkey)                               | [`0x2b79…E8F5`](https://explorer-test.qday.info/address/0x2b79d634F523ec211356DEf8740aA433ea37E8F5) | [`0x832d02c3…`](https://explorer-test.qday.info/tx/0x832d02c3c0570f7e08cf8d60daf96ed9a0418567b80e1be56e51c6be94687d85) |
| BillAccount (implementation) | The passkey account every person's account copies (WebAuthn, ERC-4337, ERC-7739, ERC-7821)                      | [`0x9C42…CDdc`](https://explorer-test.qday.info/address/0x9C4258F5C3a90901E629f264B631c322e2B1CDdc) | [`0x832d02c3…`](https://explorer-test.qday.info/tx/0x832d02c3c0570f7e08cf8d60daf96ed9a0418567b80e1be56e51c6be94687d85) |
| BillPaymaster                | Pays the gas of operations Uchi signed for, so nobody needs tQDAY                                               | [`0xAa02…8792`](https://explorer-test.qday.info/address/0xAa02AC45865E70052Ba9D96448d2839006438792) | [`0x2f2d936e…`](https://explorer-test.qday.info/tx/0x2f2d936ec5978ca3a107dfe19fb3442bc9842f0facdc060f873fe4628697859b) |

Money held in `BillEscrow` and `CardHolds` can only go back to the person it came from or to one settlement address fixed at deploy. The contracts are in [`packages/contracts`](packages/contracts) (`pnpm --filter @uchi/contracts test`, `test:fork`).

## Licence

MIT. See [CREDITS.md](CREDITS.md) for what we build on.
