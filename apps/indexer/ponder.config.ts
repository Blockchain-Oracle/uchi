// Uchi's indexer: the escrow, account creations, operations our paymaster sponsored, and every tUSD8 transfer, read
// from Aevum over HTTPS (no WebSocket RPC there) in ranges of at most 1,000 blocks.
import { addresses, billAccountFactoryAbi, billEscrowAbi, firstBlock } from "@uchi/chain"
import {
  AEVUM_BLOCK_TIME_MS,
  AEVUM_CHAIN_ID,
  AEVUM_MAX_LOG_RANGE,
  AEVUM_RPC_URL,
} from "@uchi/config"
import { createConfig } from "ponder"
import { erc20Abi } from "viem"
import { entryPoint07Abi } from "viem/account-abstraction"

export default createConfig({
  chains: {
    aevum: {
      id: AEVUM_CHAIN_ID,
      rpc: process.env.AEVUM_RPC_URL ?? AEVUM_RPC_URL,
      pollingInterval: AEVUM_BLOCK_TIME_MS,
      ethGetLogsBlockRange: Number(AEVUM_MAX_LOG_RANGE),
    },
  },
  contracts: {
    BillEscrow: {
      abi: billEscrowAbi,
      chain: "aevum",
      address: addresses.billEscrow,
      startBlock: firstBlock,
    },
    AccountFactory: {
      abi: billAccountFactoryAbi,
      chain: "aevum",
      address: addresses.accountFactory,
      startBlock: firstBlock,
    },
    EntryPoint: {
      abi: entryPoint07Abi,
      chain: "aevum",
      address: addresses.entryPoint,
      startBlock: firstBlock,
      filter: { event: "UserOperationEvent", args: { paymaster: addresses.paymaster } },
    },
    Tusd8: { abi: erc20Abi, chain: "aevum", address: addresses.tusd8, startBlock: firstBlock },
  },
})
