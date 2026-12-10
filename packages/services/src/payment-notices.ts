/**
 * A payment's notices, written in the transaction that moves it (acceptance/S06.md D-S06-14): delivered, still
 * waiting (once), refunded, an AI app's payment, and a family member paying a link (to its asker). An auto top-up's
 * delivery is told by the scheduler, with its bill's name.
 */
import { currencyOf } from "@uchi/config"
import { formatBillAmount, formatUsd } from "@uchi/core"
import { account, agentAllowance, oauthGrant, payLink, savedBill } from "@uchi/db"
import { localeTag, t, tMaybe } from "@uchi/i18n"
import { and, eq, like } from "drizzle-orm"
import type { Exec } from "./email-queue.ts"
import { addNotice } from "./notices.ts"
import type { PaymentRow } from "./payments.ts"

type NoticeDb = Parameters<typeof addNotice>[0]

const biller = (id: string) => tMaybe(`biller.${id}`) ?? id
const time = (d: Date | null) =>
  d
    ? new Intl.DateTimeFormat(localeTag(), {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Africa/Lagos",
      }).format(d)
    : ""

/** The bill's own name when it's saved ("Mum's meter"), else its biller and last four digits. */
async function labelOf(db: Exec, p: PaymentRow): Promise<string> {
  const [b] = await db
    .select({ label: savedBill.label })
    .from(savedBill)
    .where(
      and(
        eq(savedBill.accountId, p.accountId),
        eq(savedBill.serviceId, p.serviceId),
        like(savedBill.number, `%${p.numberLast4}`),
      ),
    )
    .limit(1)
  return b?.label ?? `${biller(p.serviceId)} •••• ${p.numberLast4}`
}

export async function paymentNotices(db: NoticeDb, p: PaymentRow, was: string): Promise<void> {
  if (p.status === was) return
  const values = {
    biller: biller(p.serviceId),
    naira: formatBillAmount(p.kobo, currencyOf(p.serviceId)),
    usd: formatUsd(p.usd),
    last4: p.numberLast4,
  }
  const href = `/payments/${p.id}`
  if (p.status === "delivered" || p.status === "delivered_after_refund") {
    if (p.autoTopupId) return
    const label = await labelOf(db, p)
    if (p.agentAllowanceId) {
      const [app] = await db
        .select({ app: oauthGrant.appName, grantId: oauthGrant.id })
        .from(agentAllowance)
        .innerJoin(oauthGrant, eq(oauthGrant.id, agentAllowance.grantId))
        .where(eq(agentAllowance.id, p.agentAllowanceId))
      await addNotice(db, p.accountId, {
        kind: "ai-paid",
        values: { ...values, app: app?.app ?? "", label },
        href,
        dedupe: `ai-paid:${p.id}`,
      })
    } else {
      await addNotice(db, p.accountId, {
        kind: "delivered",
        values: { ...values, label },
        href,
        dedupe: `delivered:${p.id}`,
      })
    }
    // a family member paid a link: its asker hears it too
    if (p.linkId) {
      const [link] = await db
        .select({ owner: payLink.ownerAccountId })
        .from(payLink)
        .where(eq(payLink.id, p.linkId))
      if (link?.owner && link.owner !== p.accountId) {
        const [payer] = await db
          .select({ name: account.displayName })
          .from(account)
          .where(eq(account.id, p.accountId))
        await addNotice(db, link.owner, {
          kind: "family-paid",
          values: { ...values, label, payer: payer?.name ?? t("notice.someone") },
          href: `/p/${p.linkId}`,
          dedupe: `family-paid:${p.id}`,
        })
      }
    }
    return
  }
  if (p.status === "taking_longer")
    await addNotice(db, p.accountId, {
      kind: "taking-longer",
      values: { ...values, time: time(p.deliverBy) },
      href,
      dedupe: `taking-longer:${p.id}`,
    })
  // money back either way, each in its own words: the biller failed (refunded) or nobody delivered by the deadline
  // and it came back by itself (reclaimed: "Back to you", as the payment's page says)
  if (p.status === "refunded" || p.status === "reclaimed")
    await addNotice(db, p.accountId, {
      kind:
        was === "delivered"
          ? "payment-reversed"
          : p.status === "reclaimed"
            ? "payment-back"
            : "refunded",
      values,
      href,
      dedupe: `refunded:${p.id}`,
    })
}
