/**
 * Uchi's own addresses on Aevum testnet. Each private key lives only in `~/.uchi/` (mode 600) and in the
 * environment of the one process that uses it; the addresses are public.
 */
export const UCHI_ADDRESSES = {
  /** Deploys every contract and holds the admin role until handed over. */
  deployer: "0x1421145a9317e119589AD74e180fE4596A5322E9",
  /** Web: signs quotes only. */
  quoter: "0xec882b881974dD65e51a600A423EfED5Cb2dFc48",
  /** Worker: delivers (release) and refunds. */
  fulfiller: "0xf057fB67ea3643c81793Ee91b54460c26eE6CC66",
  /** Worker: its own lane that can only refund. */
  refunder: "0x78F8Ee568cDBe16bBf3F21f57202D2F7B2c98441",
  /** Worker: relays wallet signatures and allowance payments, so payers never hold tQDAY. */
  relayer: "0xf0DC7F88464b9F1aca1bcB7C4dd894E46f1CeC1c",
  /** Worker: the agent of every auto top-up allowance. */
  keeper: "0x5B0FA8bdFB82C95C8718eF6EC74B56121665B32F",
  /** Web: signs gas sponsorships for the paymaster. */
  paymasterSigner: "0xF1290b09F58C4386BF9d376Fe919624F76275324",
  /** Where delivered money goes; fixed in the escrow at deploy. On testnet it refills the starter pool. */
  settlement: "0xE374aa3255cbCe811bBb5C9a4914a512587959cB",
  /** Holds the starter pool of test dollars for new accounts. */
  treasury: "0xEbB11B6897997B210bb45D134620BC45c6088A1C",
} as const

export type UchiKeyRole = keyof typeof UCHI_ADDRESSES
