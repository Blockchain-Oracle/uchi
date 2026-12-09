"use client"
import type { PrivatePayment, PublicPayment } from "@uchi/api"
import { NAIRA_PRESETS_KOBO, TEST_NUMBERS } from "@uchi/config"
import { CONDITIONS, PAYMENT_STATUSES, type PaymentStatus } from "@uchi/core"
import { useEffect, useState } from "react"
import { CardTeaser } from "@/components/app/card-teaser"
import { AmountInput } from "@/components/app/pay/flow"
import { Review } from "@/components/app/pay/review"
import { NameCard } from "@/components/app/pay/sections"
import { Delivered } from "@/components/app/payment/secrets"
import { headline, Timeline } from "@/components/app/payment/timeline"
import { ReceiptStub } from "@/components/receipt/receipt-view"
import { Button, ButtonLink } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { Panel, Skeleton, StatusLine } from "@/components/ui/panel"
import { TestNetworkChip } from "@/components/ui/qday"
import { StatusPill } from "@/components/ui/status-pill"

/*
 * The kit on one page (operator only in production): every component in every state, beside each other, so a change
 * is seen everywhere at once. Values here are samples for the gallery, never shown to anyone paying.
 */

const minute = 60_000
function sample(status: PaymentStatus): PrivatePayment {
  const now = Date.now()
  const at = (m: number) => new Date(now - m * minute).toISOString()
  const tx = "0x6f1c2a7e9b0d4c3f8a5e1b2d7c9f0a3e4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e"
  const sent = !["signing", "not_funded", "held"].includes(status)
  return {
    id: `sample-${status}`,
    slug: "sample",
    version: 1,
    status,
    settling: false,
    kind: "electricity",
    serviceId: "ikeja-electric",
    variant: "prepaid",
    plan: null,
    numberLast4: "4823",
    nameChecked: true,
    kobo: "100000",
    usd: "690000",
    rate: { text: "₦1,480.67", source: "paycrest", at: at(6) },
    createdAt: at(6),
    deliverBy: new Date(now + (status === "taking_longer" ? 2 : 9) * minute).toISOString(),
    // signing and not funded never reached the escrow
    held: {
      at: status === "signing" || status === "not_funded" ? null : at(6),
      tx: status === "signing" || status === "not_funded" ? null : tx,
    },
    sent: { at: sent ? at(5) : null, tx: null },
    delivered: {
      at: status.startsWith("delivered") ? at(4) : null,
      tx: status === "delivered" ? tx : null,
    },
    refunded: {
      at: status === "refunded" || status === "delivered_after_refund" ? at(1) : null,
      tx: status === "refunded" || status === "delivered_after_refund" ? tx : null,
      reason: status === "refunded" ? "BillerFailed" : null,
    },
    reclaimed: {
      at: status === "reclaimed" ? at(1) : null,
      tx: status === "reclaimed" ? tx : null,
    },
    proofHash:
      status === "delivered"
        ? "0x9a0b1c2d3e4f5a6b7c8d9e6f1c2a7e9b0d4c3f8a5e1b2d7c9f0a3e4b5c6d7e8f"
        : null,
    proofSalt: status === "delivered" ? "0x1b2d7c9f0a3e4b5c6d7e8f9a0b1c2d3e" : null,
    orderId: tx,
    testNetwork: true,
    verifiedName: "ADEBAYO OLUWASEUN",
    number: "45067894823",
    providerReference: status === "delivered" ? "17330415528410U7" : null,
    secrets:
      status === "delivered"
        ? {
            token: "57193826410395827461",
            units: "79.9 kWh",
            kcts: ["73184920571839462015", "20571839462015731849"],
          }
        : null,
    unresolved: null,
  }
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-display text-[13px] font-semibold tracking-[0.08em] text-mute uppercase">
        {title}
      </h2>
      {children}
    </section>
  )
}

export function Gallery() {
  const [busy, setBusy] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  // the samples are timed from now: render them in the browser only, so server and client agree
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  if (!mounted) return null
  const waec: PrivatePayment = {
    ...sample("delivered"),
    kind: "exam",
    serviceId: "waec",
    secrets: {
      cards: [
        { serial: "WRN182736451", pin: "482917365028" },
        { serial: "WRN182736452", pin: "910283746512" },
      ],
    },
  }
  const showmax: PrivatePayment = {
    ...sample("delivered"),
    kind: "tv",
    serviceId: "showmax",
    secrets: { voucher: "SHM-7Q4K-PX92-LM3D" },
  }
  const airtime: PrivatePayment = {
    ...sample("delivered"),
    kind: "airtime",
    serviceId: "mtn",
    secrets: null,
  }
  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-10 pb-16">
      <header>
        <h1 className="font-display text-[28px] font-semibold tracking-[-0.02em]">Kit</h1>
        <p className="text-body-sm text-mute">
          Every component and state. Sample values; this page is for the team.
        </p>
      </header>

      <Block title="Buttons">
        <div className="flex flex-wrap items-center gap-3">
          <Button size="lg">Primary large</Button>
          <Button>Primary</Button>
          <Button size="sm">Small</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="quiet">Quiet</Button>
          <Button variant="plain">Plain</Button>
          <Button busy={busy} disabled={busy} onClick={() => setBusy(true)}>
            {busy ? "Working" : "Press for busy"}
          </Button>
          <Button disabled>Disabled</Button>
          <ButtonLink href="#" variant="secondary">
            Link
          </ButtonLink>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <TestNetworkChip />
          <TestNetworkChip mark />
          <StatusLine>A status that isn't an action</StatusLine>
          <StatusLine tone="wait">Waiting on something</StatusLine>
        </div>
      </Block>

      <Block title="Status pills">
        <div className="flex flex-wrap gap-2">
          {PAYMENT_STATUSES.map((s) => (
            <StatusPill key={s} status={s} />
          ))}
        </div>
      </Block>

      <Block title="Conditions">
        <Panel className="flex flex-col gap-3">
          {(Object.keys(CONDITIONS) as (keyof typeof CONDITIONS)[]).slice(0, 14).map((id) => (
            <ConditionLine
              key={id}
              id={id}
              values={{
                min: "₦1,000",
                max: "₦500,000",
                biller: "Ikeja Electric",
                balance: "$0.40",
                total: "$0.69",
                id: "x",
                last4: "4823",
                numberKind: "meter number",
                limit: "$300",
                held: "$120",
                time: "21:40",
              }}
            />
          ))}
          <ConditionLine id="below-minimum" values={{ min: "₦1,000" }} field />
        </Panel>
      </Block>

      <Block title="Name card">
        <div className="grid gap-4 md:grid-cols-2">
          <Panel>
            <NameCard
              biller="ikeja-electric"
              answer={undefined}
              loading
              onYes={() => undefined}
              onChangeNumber={() => undefined}
              onRetry={() => undefined}
            />
          </Panel>
          <Panel>
            <NameCard
              biller="ikeja-electric"
              answer={{
                kind: "found",
                name: "ADEBAYO OLUWASEUN",
                address: "14 Allen Avenue, Ikeja",
                owesKobo: null,
                minimumKobo: "100000",
                status: null,
                dueDate: null,
                bouquet: null,
                renewalKobo: null,
                nameCheckId: "s",
              }}
              loading={false}
              onYes={() => undefined}
              onChangeNumber={() => undefined}
              onRetry={() => undefined}
            />
          </Panel>
          <Panel>
            <NameCard
              biller="ikeja-electric"
              answer={{ kind: "test-number", nameCheckId: null }}
              loading={false}
              onYes={() => undefined}
              onChangeNumber={() => undefined}
              onRetry={() => undefined}
            />
          </Panel>
          <Panel>
            <NameCard
              biller="ikeja-electric"
              answer={{
                kind: "condition",
                id: "name-not-found",
                values: { biller: "Ikeja Electric", numberKind: "meter number", last4: "4823" },
              }}
              loading={false}
              onYes={() => undefined}
              onChangeNumber={() => undefined}
              onRetry={() => undefined}
            />
          </Panel>
        </div>
      </Block>

      <Block title="Amount">
        <div className="grid gap-4 md:grid-cols-2">
          {(
            [
              { label: "Empty", value: "", dollars: null, problem: null, balance: "50000000" },
              {
                label: "Typed",
                value: "5000",
                dollars: 3_380_000n,
                problem: null,
                balance: "50000000",
              },
              {
                label: "Below the minimum",
                value: "300",
                dollars: 203_000n,
                problem: { id: "below-minimum", values: { min: "₦1,000" } },
                balance: "50000000",
              },
              {
                label: "Not enough dollars",
                value: "50000",
                dollars: 33_800_000n,
                problem: null,
                balance: "1200000",
              },
            ] as const
          ).map((s) => (
            <Panel key={s.label}>
              <p className="label mb-3 text-mute">{s.label}</p>
              <AmountInput
                presets={NAIRA_PRESETS_KOBO.electricity}
                value={s.value}
                onChange={() => undefined}
                dollars={s.dollars}
                minKobo={100_000n}
                problem={s.problem}
                balance={s.balance}
              />
            </Panel>
          ))}
        </div>
      </Block>

      <Block title="Review (live quote for the test meter)">
        <div>
          <Button variant="secondary" onClick={() => setReviewing(true)}>
            Open the review
          </Button>
          <Review
            open={reviewing}
            onClose={() => setReviewing(false)}
            ask={{
              kind: "electricity",
              serviceId: "ikeja-electric",
              number: TEST_NUMBERS.meterPrepaid,
              variant: "prepaid",
              kobo: "100000",
            }}
            summary={{ number: TEST_NUMBERS.meterPrepaid, detail: "Prepaid", name: "TESTMETER1" }}
            sms={null}
          />
        </div>
      </Block>

      <Block title="Receipt stub">
        <div className="grid gap-4 md:grid-cols-2">
          <ReceiptStub p={sample("delivered")} />
          <ReceiptStub p={{ ...sample("refunded"), nameChecked: false }} />
        </div>
      </Block>

      <Block title="Payment states: line and timeline">
        <div className="grid gap-4 md:grid-cols-2">
          {PAYMENT_STATUSES.map((s) => {
            const p = sample(s)
            const { line, sub } = headline(p as PublicPayment, "Face ID")
            return (
              <Panel key={s} className="flex flex-col gap-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-display text-[17px] font-semibold">{line}</p>
                  <StatusPill status={s} />
                </div>
                {sub ? <p className="-mt-2 text-body-sm text-mute">{sub}</p> : null}
                <Timeline p={p} />
              </Panel>
            )
          })}
        </div>
      </Block>

      <Block title="What was delivered">
        <div className="grid gap-4 md:grid-cols-2">
          <Delivered p={sample("delivered")} />
          <Delivered p={waec} />
          <Delivered p={showmax} />
          <Delivered p={airtime} />
        </div>
      </Block>

      <Block title="Skeletons and the card">
        <div className="grid gap-4 md:grid-cols-2">
          <Panel>
            <Skeleton className="h-6 w-1/3" />
            <Skeleton className="mt-3 h-12 w-1/2" />
            <Skeleton className="mt-3 h-4 w-2/3" />
          </Panel>
          <CardTeaser />
        </div>
      </Block>
    </div>
  )
}
