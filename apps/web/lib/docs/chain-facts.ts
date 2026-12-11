import {
  AEVUM_CONTRACTS,
  AEVUM_EXPLORER_URL,
  AGENT_PROOF,
  DEMO_FILM,
  UCHI_CONTRACTS,
  type UchiContract,
  WALK_PROOF,
} from "@uchi/config"

/**
 * The docs' chain facts, read from packages/config so a redeploy updates them: each contract with its job, and the
 * real transactions by journey. The docs pages draw them as tables; the Markdown for AI readers gets the same rows.
 */
export const short = (hex: string) => `${hex.slice(0, 6)}…${hex.slice(-4)}`

const JOB: Record<UchiContract, [string, string]> = {
  accountFactory: [
    "BillAccountFactory",
    "Makes each person's passkey account at an address known before it exists",
  ],
  accountImplementation: [
    "BillAccount",
    "The account itself: checks a passkey (P-256) signature on every operation",
  ],
  paymaster: [
    "BillPaymaster",
    "Pays the network fee for operations Uchi's server signed, so nobody needs tQDAY",
  ],
  billEscrow: [
    "BillEscrow",
    "Holds a bill's money until the biller delivers, or sends it back by itself",
  ],
  cardHolds: [
    "CardHolds",
    "Holds the money for a card purchase before the card issuer hears approve",
  ],
  allowances: [
    "Allowances",
    "The limits an AI app, a card or a schedule may spend within, checked on every payment",
  ],
  invoices: ["Invoices", "Checks the passkey signature on an invoice, then pays its issuer"],
  invoiceInboxes: ["InvoiceInboxes", "Gives every invoice its own address for a plain transfer"],
}

const ORDER: UchiContract[] = [
  "accountFactory",
  "accountImplementation",
  "paymaster",
  "billEscrow",
  "cardHolds",
  "allowances",
  "invoices",
  "invoiceInboxes",
]

/** The contracts table's columns, on the page and in its Markdown. */
export const CONTRACT_COLUMNS = ["Contract", "Job", "Address"] as const

/** Uchi's eight contracts, then the two it uses that QDay deployed. */
export const CONTRACT_ROWS: { name: string; job: string; address: string; ours: boolean }[] = [
  ...ORDER.map((key) => {
    const [name, job] = JOB[key]
    return { name, job, address: UCHI_CONTRACTS[key].address, ours: true }
  }),
  {
    name: "tUSD8",
    job: "Aevum's test dollar (6 decimals), the money every payment moves",
    address: AEVUM_CONTRACTS.tusd8,
    ours: false,
  },
  {
    name: "EntryPoint v0.7",
    job: "The standard account-abstraction entry every operation goes through",
    address: AEVUM_CONTRACTS.entryPoint,
    ours: false,
  },
]

/** A transaction the demo film recorded, by its step. */
const film = (key: (typeof DEMO_FILM.proof)[number]["key"]) =>
  DEMO_FILM.proof.find((p) => p.key === key)?.tx ?? ""

export const PROOF: { group: string; rows: [string, string][] }[] = [
  {
    group: "A bill",
    rows: [
      ["Money held in BillEscrow", WALK_PROOF.billHeld],
      ["Biller delivered: released to settlement", WALK_PROOF.billDelivered],
      ["Biller failed: back to the payer", WALK_PROOF.billFailedBack],
      ["Deadline passed: back by itself", WALK_PROOF.billLateBack],
    ],
  },
  {
    group: "A card purchase",
    rows: [
      ["Card hold mined in CardHolds (contract walk)", WALK_PROOF.cardHeld],
      ["Never captured: back by itself", WALK_PROOF.cardLateBack],
    ],
  },
  {
    group: "An AI app's allowance",
    rows: [
      ["Over the limit: refused by Aevum", AGENT_PROOF.overLimit],
      ["A meter it wasn't allowed: refused", AGENT_PROOF.newMeter],
      ["A kind of shop switched off: refused", AGENT_PROOF.shopKindOff],
      ["Stop pressed in the chat", AGENT_PROOF.stopped],
    ],
  },
  {
    group: "An invoice",
    rows: [
      ["Paid: signature checked, issuer paid", WALK_PROOF.invoicePaid],
      ["Paid again: refused", WALK_PROOF.invoicePaidAgain],
      ["Paid after a cancel: refused", WALK_PROOF.invoicePayCancelled],
    ],
  },
  {
    group: "The demo film, 11 Dec",
    rows: [
      ["Mum's meter: money held", film("held")],
      ["Delivered: released to settlement", film("delivered")],
      ["Claude's allowance signed", film("allowed")],
      ["Over its most per payment ($0.15): refused by Aevum", film("refused")],
      ["Stopped from the chat", film("stopped")],
    ],
  },
]

const link = (kind: "address" | "tx", hash: string) =>
  `[${short(hash)}](${AEVUM_EXPLORER_URL}/${kind}/${hash})`

/** The contracts table as Markdown, for /llms-full.txt and each page's .md. */
export function contractsMarkdown() {
  return [
    `| ${CONTRACT_COLUMNS.join(" | ")} |`,
    "|---|---|---|",
    ...CONTRACT_ROWS.map(
      (r) => `| ${r.name} | ${r.job} | ${link("address", r.address)} (${r.address}) |`,
    ),
  ].join("\n")
}

/** The proof transactions as Markdown, one table per journey or just the one asked for. */
export function proofMarkdown(only?: string) {
  return PROOF.filter((g) => !only || g.group === only)
    .map((g) =>
      [
        `**${g.group}**`,
        "",
        "| Step | Transaction |",
        "|---|---|",
        ...g.rows.map(([what, hash]) => `| ${what} | ${link("tx", hash)} |`),
      ].join("\n"),
    )
    .join("\n\n")
}

/** Swaps the chain components in a page's Markdown for their tables, so AI readers get the addresses too. */
export function expandChain(markdown: string) {
  return markdown
    .replace(/<Contracts\s*\/>/g, () => contractsMarkdown())
    .replace(/<Proof(?:\s+only="([^"]+)")?\s*\/>/g, (_, only?: string) => proofMarkdown(only))
}
