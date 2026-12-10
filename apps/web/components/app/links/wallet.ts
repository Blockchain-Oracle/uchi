"use client"
import type { WalletPrepared } from "@uchi/api"
import {
  AEVUM_CHAIN_ID,
  AEVUM_CHAIN_NAME,
  AEVUM_EXPLORER_URL,
  AEVUM_NATIVE_SYMBOL,
  AEVUM_RPC_URL,
  WALLETCONNECT_PROJECT_ID,
} from "@uchi/config"

/** A way to reach a wallet: one already in this browser, or a phone over WalletConnect. */
export type Connect = () => Promise<{ provider: Eip1193; name: string }>

/** An EIP-1193 provider: the one call every wallet answers. */
export type Eip1193 = {
  request: (a: { method: string; params?: unknown[] | object }) => Promise<unknown>
  on?: (event: string, fn: (...args: unknown[]) => void) => void
  removeListener?: (event: string, fn: (...args: unknown[]) => void) => void
  disconnect?: () => Promise<void>
}

/** A wallet in this browser, as it announces itself (EIP-6963): its own name and icon. */
export type BrowserWallet = { id: string; name: string; icon: string; provider: Eip1193 }

const CHAIN_HEX = `0x${AEVUM_CHAIN_ID.toString(16)}`

/** The wallets installed in this browser (EIP-6963), or the one old-style `window.ethereum`. */
export function findBrowserWallets(wait = 300): Promise<BrowserWallet[]> {
  if (typeof window === "undefined") return Promise.resolve([])
  return new Promise((resolve) => {
    const found = new Map<string, BrowserWallet>()
    const onAnnounce = (e: Event) => {
      const d = (e as CustomEvent).detail as {
        info: { uuid: string; name: string; icon: string; rdns: string }
        provider: Eip1193
      }
      if (d?.info?.rdns && !found.has(d.info.rdns))
        found.set(d.info.rdns, {
          id: d.info.rdns,
          name: d.info.name,
          icon: d.info.icon,
          provider: d.provider,
        })
    }
    window.addEventListener("eip6963:announceProvider", onAnnounce)
    window.dispatchEvent(new Event("eip6963:requestProvider"))
    setTimeout(() => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce)
      const legacy = (window as unknown as { ethereum?: Eip1193 & { isMetaMask?: boolean } })
        .ethereum
      if (found.size === 0 && legacy)
        found.set("injected", {
          id: "injected",
          name: legacy.isMetaMask ? "MetaMask" : "Browser wallet",
          icon: "",
          provider: legacy,
        })
      resolve([...found.values()])
    }, wait)
  })
}

/**
 * A phone wallet over WalletConnect: its QR on a computer, the wallet list on a phone. Loaded only when pressed, so
 * the page never ships it otherwise.
 */
export async function connectPhoneWallet(): Promise<{ provider: Eip1193; name: string }> {
  const { EthereumProvider } = await import("@walletconnect/ethereum-provider")
  const origin = window.location.origin
  const provider = await EthereumProvider.init({
    projectId: WALLETCONNECT_PROJECT_ID,
    optionalChains: [AEVUM_CHAIN_ID],
    rpcMap: { [AEVUM_CHAIN_ID]: AEVUM_RPC_URL },
    showQrModal: true,
    // Uchi is light only: the pairing modal too, in ink
    qrModalOptions: {
      themeMode: "light",
      themeVariables: {
        "--wcm-accent-color": "#161617",
        "--wcm-z-index": "1000",
      },
    },
    metadata: {
      name: "Uchi",
      description: "Pay a bill back home",
      url: origin,
      icons: [`${origin}/icon.svg`],
    },
  })
  // closing the pairing modal rejects with "Connection request reset": the person changed their mind
  await provider.connect({ optionalChains: [AEVUM_CHAIN_ID] }).catch((e: unknown) => {
    throw new WalletError(
      isRejected(e) || /reset/i.test(String((e as Error)?.message)) ? "cancelled" : "unsupported",
    )
  })
  const peer = provider.session?.peer.metadata.name
  return { provider: provider as unknown as Eip1193, name: peer || "Phone wallet" }
}

/** Asks the wallet for its address. */
export async function accountOf(p: Eip1193): Promise<string> {
  const list = (await p.request({ method: "eth_requestAccounts" })) as string[]
  const first = list?.[0]
  if (!first) throw new WalletError("cancelled")
  return first
}

/** Puts the wallet on Aevum, adding the network first when it doesn't know it. */
export async function onAevum(p: Eip1193): Promise<void> {
  const now = (await p.request({ method: "eth_chainId" }).catch(() => null)) as string | null
  if (now && Number.parseInt(now, 16) === AEVUM_CHAIN_ID) return
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] })
  } catch (e) {
    if (isRejected(e)) throw new WalletError("cancelled")
    await p
      .request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: CHAIN_HEX,
            chainName: AEVUM_CHAIN_NAME,
            nativeCurrency: {
              name: AEVUM_NATIVE_SYMBOL,
              symbol: AEVUM_NATIVE_SYMBOL,
              decimals: 18,
            },
            rpcUrls: [AEVUM_RPC_URL],
            blockExplorerUrls: [AEVUM_EXPLORER_URL],
          },
        ],
      })
      .catch((err) => {
        throw new WalletError(isRejected(err) ? "cancelled" : "wrong-network")
      })
    // some wallets add the network without moving to it
    await p
      .request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] })
      .catch(() => undefined)
  }
  const after = (await p.request({ method: "eth_chainId" }).catch(() => null)) as string | null
  if (after && Number.parseInt(after, 16) !== AEVUM_CHAIN_ID) throw new WalletError("wrong-network")
}

/** The one signature: tUSD8's ReceiveWithAuthorization, as the server built it. */
export async function signReceive(
  p: Eip1193,
  address: string,
  typed: Extract<WalletPrepared, { kind: "ready" }>["typedData"],
): Promise<string> {
  const data = {
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      ...typed.types,
    },
    domain: typed.domain,
    primaryType: typed.primaryType,
    message: typed.message,
  }
  try {
    return (await p.request({
      method: "eth_signTypedData_v4",
      params: [address, JSON.stringify(data)],
    })) as string
  } catch (e) {
    throw new WalletError(isRejected(e) ? "cancelled" : "unsupported")
  }
}

export class WalletError extends Error {
  constructor(readonly reason: "cancelled" | "wrong-network" | "unsupported") {
    super(reason)
  }
}

/** A person said no in their wallet (EIP-1193 4001, or a WalletConnect rejection). */
function isRejected(e: unknown): boolean {
  const code = (e as { code?: number })?.code
  const msg = String((e as { message?: string })?.message ?? "").toLowerCase()
  return code === 4001 || msg.includes("reject") || msg.includes("denied") || msg.includes("cancel")
}

/** This page, reopened inside a phone wallet's own browser (each wallet's documented deep link). */
export function walletBrowserLinks(url: string) {
  const bare = url.replace(/^https?:\/\//, "")
  const enc = encodeURIComponent(url)
  return [
    { name: "MetaMask", href: `https://link.metamask.io/dapp/${bare}` },
    {
      name: "Trust",

      href: `https://link.trustwallet.com/open_url?coin_id=60&url=${enc}`,
    },
    { name: "Coinbase", href: `https://go.cb-w.com/dapp?cb_url=${enc}` },
    {
      name: "OKX",

      href: `https://web3.okx.com/download?deeplink=${encodeURIComponent(`okx://wallet/dapp/url?dappUrl=${enc}`)}`,
    },
  ]
}
