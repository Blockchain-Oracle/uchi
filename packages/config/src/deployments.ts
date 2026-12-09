/**
 * Uchi's contracts on Aevum testnet (chain 44005), written by packages/contracts/scripts/deploy.ts.
 * Explorer: https://explorer-test.qday.info/address/<address>
 */
export const UCHI_CONTRACTS = {
  allowances: {
    address: "0xC6ad828b818b79f2F6082FE723B65e5059FA8f17",
    creationTx: "0x1ace873c9d1fa7e650cec044370f55faa246cdc0cd822749af30144037d4adc8",
    block: 5298892,
  },
  billEscrow: {
    address: "0xEA870E9982597E6313A85513aa51fB9Fa79dB276",
    creationTx: "0xaa338de96cae1c16b4a774e91ec6398f6717d569a7c9d48b9c8f627645da7458",
    block: 5298895,
  },
  cardHolds: {
    address: "0x4Cea343c72A3e48B18d165c337e5691CcF3d3e3D",
    creationTx: "0x1993a2a6c58567308486c754148cfbf7b317ea61c80f3271f3d2336002472353",
    block: 5298898,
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
} as const

export type UchiContract = keyof typeof UCHI_CONTRACTS
