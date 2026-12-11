import { AEVUM_EXPLORER_URL } from "@uchi/config"
import { ArrowUpRight } from "lucide-react"
import type { ReactNode } from "react"
import { cn } from "@/lib/app/cn"
import { CONTRACT_COLUMNS, CONTRACT_ROWS, PROOF, short } from "@/lib/docs/chain-facts"

/**
 * Chain facts read from packages/config (deployments.ts, proof.ts), so a redeploy updates the docs: each contract
 * with its address and job, and real transactions anyone can open on QDay's explorer.
 */

function Explorer({
  kind,
  hash,
  children,
}: {
  kind: "address" | "tx"
  hash: string
  children?: ReactNode
}) {
  return (
    <a
      href={`${AEVUM_EXPLORER_URL}/${kind}/${hash}`}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-mono text-[12.5px] text-ink no-underline hover:underline"
    >
      {children ?? short(hash)}
      <ArrowUpRight className="size-3.5 text-mute" aria-hidden />
    </a>
  )
}

export function Contracts() {
  return (
    <div className="not-prose my-6 overflow-x-auto rounded-xl border border-rule bg-card">
      <table className="w-full min-w-[36rem] text-left text-[14px]">
        <thead>
          <tr className="border-b border-rule font-mono text-[11px] tracking-[0.08em] text-mute uppercase">
            {CONTRACT_COLUMNS.map((col) => (
              <th key={col} className="px-4 py-3 font-medium">
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {CONTRACT_ROWS.map((row) => (
            <tr
              key={row.name}
              className={cn("border-b border-rule last:border-0", row.ours ? null : "bg-wash/50")}
            >
              <td className="px-4 py-3 font-medium text-ink">{row.name}</td>
              <td className="px-4 py-3 text-body">{row.job}</td>
              <td className="px-4 py-3 whitespace-nowrap">
                <Explorer kind="address" hash={row.address} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Real transactions from the contract walks, by journey; `only` picks one group. */
export function Proof({ only }: { only?: string }) {
  const groups = only ? PROOF.filter((g) => g.group === only) : PROOF
  return (
    <div className="not-prose my-6 grid gap-3">
      {groups.map((g) => (
        <div key={g.group} className="overflow-hidden rounded-xl border border-rule bg-card">
          {only ? null : (
            <p className="border-b border-rule bg-wash px-4 py-2 font-mono text-[11px] tracking-[0.08em] text-mute uppercase">
              {g.group}
            </p>
          )}
          <ul>
            {g.rows.map(([what, hash]) => (
              <li
                key={hash}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-rule px-4 py-2.5 text-[14px] last:border-0"
              >
                <span className="text-body">{what}</span>
                <Explorer kind="tx" hash={hash} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

/** One address or transaction inline, linked to the explorer. */
export function Tx({ hash }: { hash: string }) {
  return <Explorer kind={hash.length > 42 ? "tx" : "address"} hash={hash} />
}
