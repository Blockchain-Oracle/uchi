/**
 * Uchi's contracts on Aevum testnet (chain 44005), written by packages/contracts/scripts/deploy.ts.
 * Explorer: https://explorer-test.qday.info/address/<address>
 */
export const UCHI_CONTRACTS = {
  invoiceInboxes: {
    address: "0x07b29Af25B4e9f0E3173f02F5975a64cFd50630b",
    creationTx: "0x54a119397af747940fed00691fce25282406ecc50fb585b6253820ab8c27ff8d",
    block: 5365777,
  },
  allowances: {
    address: "0xAee57e0277C445338fC9300D205bd1C57F7F8A5e",
    creationTx: "0xaba5d4e52e6cef66441b541b89aee1c5fe9baa130feffaaeadf1a47331184ea4",
    block: 5320342,
  },
  billEscrow: {
    address: "0x7ADA31F4106163F15916d0F814b45972050c5e61",
    creationTx: "0xed82314d9611f8f0ecefea2366920049e7765cf753a3602d2ee19f6d9c08dc8e",
    block: 5320345,
  },
  cardHolds: {
    address: "0x1a99Df105382B56faB7d8FBfDF1c83363429Ca48",
    creationTx: "0xf932b0524a458b508808dc82f37239675798a8c0347ad61f0a3ba72e1607b1a6",
    block: 5320348,
  },
  accountFactory: {
    address: "0x2b79d634F523ec211356DEf8740aA433ea37E8F5",
    creationTx: "0x832d02c3c0570f7e08cf8d60daf96ed9a0418567b80e1be56e51c6be94687d85",
    block: 5298901,
  },
  accountImplementation: {
    address: "0x9C4258F5C3a90901E629f264B631c322e2B1CDdc",
    creationTx: "0x832d02c3c0570f7e08cf8d60daf96ed9a0418567b80e1be56e51c6be94687d85",
    block: 5298901,
  },
  paymaster: {
    address: "0xAa02AC45865E70052Ba9D96448d2839006438792",
    creationTx: "0x2f2d936ec5978ca3a107dfe19fb3442bc9842f0facdc060f873fe4628697859b",
    block: 5298904,
  },
  invoices: {
    address: "0x7E148e0aa10F6B6005504DD1FA186d1513a5540E",
    creationTx: "0xa4932c2e9b5fbf3ade98c95cb3324b91641e0c78df03eed23f153fb825d0d424",
    block: 5356387,
  },
} as const

export type UchiContract = keyof typeof UCHI_CONTRACTS
