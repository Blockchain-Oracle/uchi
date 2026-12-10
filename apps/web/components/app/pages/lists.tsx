"use client"
import { useQuery } from "@tanstack/react-query"
import { t } from "@uchi/i18n"
import { Bookmark, History } from "lucide-react"
import { PurchaseRow } from "@/components/app/card/purchase-row"
import { Saved } from "@/components/app/home"
import { PaymentRow } from "@/components/app/payment-row"
import { useMe } from "@/components/app/providers"
import { RefusalRow } from "@/components/app/refusal-row"
import { SendRow } from "@/components/app/send-row"
import { ButtonLink } from "@/components/ui/button"
import { PageTitle, Panel, Skeleton } from "@/components/ui/panel"
import { useHref } from "@/lib/app/base"
import { api, keys } from "@/lib/app/client"

/** Nothing here yet: faint rows of what will be, over them one line, how it fills and the one way to make it. */
function Empty({
  Icon,
  title,
  line,
  cta,
}: {
  Icon: typeof History
  title: string
  line: string
  cta: string
}) {
  const href = useHref()
  return (
    <Panel className="relative overflow-hidden px-6 py-14 text-center">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-5 top-5 flex flex-col gap-3 opacity-60 sm:inset-x-6"
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="flex items-center gap-3 rounded-lg border border-rule/70 px-3 py-3"
          >
            <span className="size-9 shrink-0 rounded-full bg-wash" />
            <span className="flex-1">
              <span className="block h-3 w-1/3 rounded-full bg-wash" />
              <span className="mt-2 block h-2.5 w-1/2 rounded-full bg-muted" />
            </span>
            <span className="h-5 w-16 rounded-full bg-muted" />
          </div>
        ))}
      </div>
      {/* the rows fade out behind the words */}
      <div
        aria-hidden
        className="absolute inset-0 bg-[radial-gradient(ellipse_70%_60%_at_50%_50%,var(--color-card)_45%,transparent_100%)]"
      />
      <div className="relative flex flex-col items-center gap-3">
        <span className="grid size-14 place-items-center rounded-full bg-ink text-on-ink">
          <Icon className="size-6" aria-hidden />
        </span>
        <p className="mt-2 font-display text-[22px] leading-tight font-semibold tracking-[-0.03em] text-balance">
          {title}
        </p>
        <p className="max-w-sm text-body-md text-mute text-pretty">{line}</p>
        <ButtonLink href={href("/pay")} className="mt-3">
          {cta}
        </ButtonLink>
      </div>
    </Panel>
  )
}

function Rows() {
  return (
    <Panel aria-busy className="flex flex-col gap-4">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-11 rounded-full" />
          <div className="flex-1">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="mt-2 h-3.5 w-1/2" />
          </div>
          <Skeleton className="h-6 w-20 rounded-full" />
        </div>
      ))}
    </Panel>
  )
}

/** Every payment of this account, newest first (the last 20 in S02). */
export function Activity() {
  const me = useMe().data
  const q = useQuery({
    queryKey: keys.payments,
    queryFn: api.payments,
    enabled: me?.signedIn === true,
  })
  const sends = useQuery({
    queryKey: keys.sends,
    queryFn: api.sends,
    enabled: me?.signedIn === true,
  })
  const refusals = useQuery({
    queryKey: keys.refusals,
    queryFn: api.refusals,
    enabled: me?.signedIn === true,
  })
  const cards = useQuery({
    queryKey: keys.cards,
    queryFn: api.cards,
    enabled: me?.signedIn === true,
  })
  // bills, card purchases, sends and AI apps' refusals together, newest first: dollars that left the account have a
  // record here, and so does every attempt Aevum refused
  const rows = [
    ...(q.data?.payments ?? []).map((p) => ({
      at: p.createdAt,
      el: <PaymentRow key={p.id} p={p} />,
    })),
    ...(cards.data?.purchases ?? []).map((p) => ({
      at: p.createdAt,
      el: <PurchaseRow key={p.id} p={p} />,
    })),
    ...(sends.data?.sends ?? []).map((s) => ({
      at: s.createdAt,
      el: <SendRow key={s.hash} s={s} />,
    })),
    // a refused card purchase is already its own Declined row above; a refused bill has only this one
    ...(refusals.data?.refusals ?? [])
      .filter((r) => r.kind !== "card")
      .map((r) => ({
        at: r.createdAt,
        el: <RefusalRow key={r.id} r={r} />,
      })),
  ].sort((a, b) => b.at.localeCompare(a.at))
  return (
    <div data-wide className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <PageTitle title={t("activity.title")} line={t("activity.line")} />
      {!me?.signedIn ? (
        <Empty
          Icon={History}
          title={t("activity.empty")}
          line={t("activity.emptyLine")}
          cta={t("bills.emptyFix")}
        />
      ) : q.isPending ? (
        <Rows />
      ) : rows.length === 0 ? (
        <Empty
          Icon={History}
          title={t("activity.empty")}
          line={t("activity.emptyLine")}
          cta={t("bills.emptyFix")}
        />
      ) : (
        <>
          <Panel className="p-2 sm:p-2">
            <ul className="flex flex-col">{rows.map((r) => r.el)}</ul>
          </Panel>
          <p className="px-1 text-body-sm text-mute">{t("activity.more")}</p>
        </>
      )}
    </div>
  )
}

/** The bills this account saved, each one press from paying again. */
export function Bills() {
  const me = useMe().data
  const q = useQuery({
    queryKey: keys.savedBills,
    queryFn: api.savedBills,
    enabled: me?.signedIn === true,
  })
  return (
    <div data-wide className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <PageTitle title={t("bills.title")} line={t("bills.line")} />
      {me?.signedIn && q.isPending ? (
        <Rows />
      ) : !me?.signedIn || !q.data?.bills.length ? (
        <Empty
          Icon={Bookmark}
          title={t("bills.empty")}
          line={t("bills.emptyLine")}
          cta={t("bills.emptyFix")}
        />
      ) : (
        <Saved bills={q.data.bills} grid />
      )}
    </div>
  )
}
