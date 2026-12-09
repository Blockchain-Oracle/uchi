/** Aevum testnet: the only network Uchi runs on. Shanghai EVM; blocks about every second. */
export const AEVUM_CHAIN_ID = 44005
export const AEVUM_CHAIN_NAME = "Aevum testnet"
export const AEVUM_RPC_URL = "https://rpc-test.qday.info"
export const AEVUM_EXPLORER_URL = "https://explorer-test.qday.info"
/** QDay's ERC-4337 bundler (EntryPoint v0.7). It forgets receipts after minutes. */
export const AEVUM_BUNDLER_URL = "https://bundler.qday.info"
export const AEVUM_NATIVE_SYMBOL = "tQDAY"
export const AEVUM_BLOCK_TIME_MS = 1_000
/** The most blocks one eth_getLogs call may cover on Aevum. There is no WebSocket RPC: poll over HTTPS. */
export const AEVUM_MAX_LOG_RANGE = 1_000n

/** The Aevum community: its faucet is `/faucet <address>` in #faucet (1 tQDAY and 5 tUSD8 once). */
export const AEVUM_DISCORD_URL = "https://discord.gg/bYPhjmrSfK"
/** QDay's web faucet asks the recipient to hold a little ETH, USDT or USDC on Ethereum mainnet. */
export const QDAY_WEB_FAUCET_URL = "https://faucet.qday.info/en"
/** QDay's own site: QDay makes Aevum. */
export const QDAY_SITE_URL = "https://qday.io"

/** Contracts that already exist on Aevum testnet. */
export const AEVUM_CONTRACTS = {
  /** ERC-4337 EntryPoint v0.7, pinned. */
  entryPoint: "0x0000000071727De22E5E9d8BAf0edAc6f37da032",
  /** tUSD8: Circle FiatToken v2.2 behind a proxy; domain "tUSD8", version "2". */
  tusd8: "0x456569838f1d43009A91ebA4263147Afd7233483",
  multicall3: "0xcA11bde05977b3631167028862bE2a173976CA11",
} as const

/**
 * Aevum's base fee sits at 7 wei, but nodes expect a tip of about 1.2 gwei (`eth_maxPriorityFeePerGas`). Our own
 * transactions (deploys, the worker's and the gateway's sends) pay this flat price, sent as legacy transactions.
 */
export const AEVUM_GAS_PRICE_WEI = 1_500_000_000n

/** tUSD8 has six decimals; people type and read two. */
export const TOKEN_DECIMALS = 6
export const DISPLAY_DECIMALS = 2

/**
 * WalletConnect (Reown) project for "Pay from a wallet". Shared with another of Abu's projects (the free plan
 * allows one per team); its domain allowlist is empty, so every domain is allowed. Public by design.
 */
export const WALLETCONNECT_PROJECT_ID = "2de915dd04a14643992bab7a5e420cdd"
