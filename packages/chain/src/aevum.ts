import {
  AEVUM_CHAIN_ID,
  AEVUM_CHAIN_NAME,
  AEVUM_CONTRACTS,
  AEVUM_EXPLORER_URL,
  AEVUM_NATIVE_SYMBOL,
  AEVUM_RPC_URL,
  UCHI_CONTRACTS,
} from "@uchi/config"
import { type Address, defineChain, type Hex } from "viem"

export const aevum = defineChain({
  id: AEVUM_CHAIN_ID,
  name: AEVUM_CHAIN_NAME,
  nativeCurrency: { name: AEVUM_NATIVE_SYMBOL, symbol: AEVUM_NATIVE_SYMBOL, decimals: 18 },
  rpcUrls: { default: { http: [AEVUM_RPC_URL] } },
  blockExplorers: { default: { name: "Aevum explorer", url: AEVUM_EXPLORER_URL } },
  contracts: { multicall3: { address: AEVUM_CONTRACTS.multicall3 } },
})

/** Every address Uchi talks to on Aevum, typed. */
export const addresses = {
  entryPoint: AEVUM_CONTRACTS.entryPoint as Address,
  tusd8: AEVUM_CONTRACTS.tusd8 as Address,
  billEscrow: UCHI_CONTRACTS.billEscrow.address as Address,
  accountFactory: UCHI_CONTRACTS.accountFactory.address as Address,
  paymaster: UCHI_CONTRACTS.paymaster.address as Address,
  allowances: UCHI_CONTRACTS.allowances.address as Address,
  cardHolds: UCHI_CONTRACTS.cardHolds.address as Address,
  invoices: UCHI_CONTRACTS.invoices.address as Address,
  invoiceInboxes: UCHI_CONTRACTS.invoiceInboxes.address as Address,
} as const

/** The block the indexer starts from: the first of Uchi's contracts. */
export const firstBlock = Math.min(...Object.values(UCHI_CONTRACTS).map((c) => c.block))

export const txUrl = (hash: Hex) => `${AEVUM_EXPLORER_URL}/tx/${hash}`
export const addressUrl = (address: Address) => `${AEVUM_EXPLORER_URL}/address/${address}`
