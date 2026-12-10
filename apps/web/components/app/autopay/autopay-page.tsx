"use client"
import { useQuery } from "@tanstack/react-query"
import type { AgentGrantView } from "@uchi/api"
import { MCP_ENDPOINT, MCP_ORIGIN } from "@uchi/config"
import { t } from "@uchi/i18n"
import { ArrowUpRight, ChevronRight } from "lucide-react"
import Link from "next/link"
import { AppMark } from "@/components/app/connect/connect-page"
import { useMe } from "@/components/app/providers"
import { CopyButton } from "@/components/ui/copy"
import { Label, Panel, Skeleton, SoonChip } from "@/components/ui/panel"
import { allowanceSentence, termsOf } from "@/lib/app/allowance"
import { useHref } from "@/lib/app/base"
import { shortDate } from "@/lib/app/card"
import { api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { usd } from "@/lib/app/format"

/**
 * Autopay (`/autopay`): the AI apps connected to this account, each with what its allowance lets it pay and what's
 * left, and the way in when there are none. Auto top-ups join this place in S06.
 */
export function AutopayPage() {
  const me = useMe().data
  const member = me?.signedIn === true
  const q = useQuery({
    queryKey: keys.allowances,
    queryFn: api.allowances,
    enabled: member,
    refetchInterval: (query) =>
      query.state.data?.grants.some(
        (g) => g.allowance?.state === "stopping" || g.allowance?.state === "signing",
      )
        ? 3_000
        : 30_000,
  })
  const grants = q.data?.grants ?? []
  const connected = grants.filter((g) => !g.revokedAt)
  const disconnected = grants.filter((g) => g.revokedAt)
  return (
    <div className="flex w-full flex-col gap-6">
      <div>
        <h1 className="font-display text-page-title">{t("autopay.title")}</h1>
        <p className="mt-1.5 max-w-xl text-body-md text-mute">{t("autopay.line")}</p>
      </div>
      <div className="flex gap-2">
        <span
          aria-current="page"
          className="inline-flex h-10 items-center rounded-full bg-ink px-4 text-[14px] font-semibold text-on-ink"
        >
          {t("autopay.tab.ai")}
        </span>
        <span className="inline-flex h-10 items-center gap-2 rounded-full bg-wash px-4 text-[14px] font-semibold text-mute">
          {t("autopay.tab.topups")}
          <SoonChip label={t("home.card.soon")} />
        </span>
      </div>
      {member && q.isPending ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : grants.length === 0 ? (
        <Empty />
      ) : (
        <>
          {connected.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {connected.map((g) => (
                <GrantRow key={g.id} g={g} />
              ))}
            </ul>
          ) : null}
          {/* apps that were disconnected keep their page (what they paid, what was refused), below the rest */}
          {disconnected.length > 0 ? (
            <section className="flex flex-col gap-3">
              <Label className="px-1 text-mute">{t("autopay.ai.disconnectedList")}</Label>
              <ul className="flex flex-col gap-3">
                {disconnected.map((g) => (
                  <GrantRow key={g.id} g={g} />
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
      {grants.length > 0 ? <Address /> : null}
    </div>
  )
}

function GrantRow({ g }: { g: AgentGrantView }) {
  const href = useHref()
  const a = g.allowance
  const live = a?.state === "active"
  const line = g.revokedAt
    ? t("autopay.ai.disconnected", { date: shortDate(g.revokedAt) })
    : live && a
      ? a.left !== null && a.periodEndsAt
        ? t("card.left", { left: usd(a.left), date: shortDate(a.periodEndsAt) })
        : t("card.ends", { date: shortDate(a.endsAt) })
      : a?.state === "stopped" && a.stoppedBy
        ? t(`allowance.stoppedBy.${a.stoppedBy}`, { date: shortDate(a.stoppedAt ?? a.endsAt) })
        : a && (a.state === "stopped" || a.state === "stopping")
          ? t(`allowance.state.${a.state}`)
          : t("autopay.ai.readOnly")
  return (
    <li>
      <Link
        href={href(`/autopay/${g.id}`)}
        className="flex items-center gap-4 rounded-xl border border-rule bg-card p-4 transition-colors hover:bg-paper sm:p-5"
      >
        <AppMark app={g} size="size-12" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-[16px] font-semibold">{g.appName}</span>
            {live ? (
              <span className="rounded-full bg-delivered-surface px-2 py-0.5 text-[12px] font-semibold text-delivered">
                {t("allowance.state.active")}
              </span>
            ) : null}
          </span>
          <span className="mt-0.5 block text-body-sm text-pretty text-mute">
            {live && a ? allowanceSentence(g.appName, termsOf(a)) : line}
          </span>
          {live ? <span className="mt-1 block text-body-sm font-medium">{line}</span> : null}
        </span>
        <ChevronRight className="size-5 shrink-0 text-mute" aria-hidden />
      </Link>
    </li>
  )
}

function Address({ className }: { className?: string }) {
  return (
    <Panel className={cn("flex flex-col gap-3", className)}>
      <Label>{t("autopay.ai.address")}</Label>
      <div className="flex flex-wrap items-center gap-3">
        <code className="min-w-0 rounded-md bg-paper px-3 py-2 font-mono text-[14px] break-all">
          {MCP_ENDPOINT}
        </code>
        <CopyButton text={MCP_ENDPOINT} />
      </div>
      <a
        href={MCP_ORIGIN}
        target="_blank"
        rel="noopener"
        className="inline-flex w-fit items-center gap-1 text-body-sm font-semibold underline-offset-4 hover:underline"
      >
        {t("autopay.ai.empty.cta")}
        <ArrowUpRight className="size-4" aria-hidden />
      </a>
    </Panel>
  )
}

function Empty() {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="flex flex-col gap-3 rounded-xl bg-ink p-6 text-on-ink sm:p-8">
        <div className="flex gap-2">
          <img src="/logos/claude.svg" alt="" className="size-10 rounded-xl bg-on-ink p-2" />
          <img src="/logos/chatgpt.svg" alt="" className="size-10 rounded-xl bg-on-ink p-2" />
        </div>
        <h2 className="font-display text-section-title">{t("autopay.ai.empty.title")}</h2>
        <p className="text-body-md text-on-ink/75 text-pretty">{t("autopay.ai.empty.body")}</p>
      </section>
      <Address />
    </div>
  )
}
