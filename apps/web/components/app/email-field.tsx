"use client"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { EmailOwnerKind } from "@uchi/api"
import { t } from "@uchi/i18n"
import { BadgeCheck, MailCheck } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { field } from "@/components/ui/field"
import { ApiError, api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"

type Problem = "invalid" | "too-many" | null

/**
 * An email address for an account, a pay link's asker or a wallet's payment (D-S04-11): typed once, confirmed through
 * the link we send it, changed or removed here. Nothing is sent to it before it is confirmed.
 */
export function EmailField({
  owner,
  id,
  title,
  body,
  className,
}: {
  owner: EmailOwnerKind
  id?: string
  title: string
  body: string
  className?: string
}) {
  const qc = useQueryClient()
  const key = keys.email(owner, id)
  const q = useQuery({ queryKey: key, queryFn: () => api.email(owner, id), staleTime: 15_000 })
  const [editing, setEditing] = useState(false)
  const [typed, setTyped] = useState("")
  const [problem, setProblem] = useState<Problem>(null)
  const now = q.data?.email ?? null

  const add = useMutation({
    mutationFn: (address: string) => api.addEmail(owner, id, address),
    onSuccess: (r) => {
      if (r.kind === "invalid" || r.kind === "too-many") return setProblem(r.kind)
      setProblem(null)
      setEditing(false)
      qc.setQueryData(key, {
        email: { address: r.kind === "sent" ? r.address : typed, confirmed: false },
      })
    },
    onError: (e) => setProblem(e instanceof ApiError && e.status === 429 ? "too-many" : "invalid"),
  })
  const remove = useMutation({
    mutationFn: () => api.removeEmail(owner, id),
    onSuccess: () => qc.setQueryData(key, { email: null }),
  })

  const form = !now || editing
  return (
    <section className={cn("flex flex-col gap-3", className)}>
      <div>
        <p className="text-[15px] font-semibold">{title}</p>
        <p className="mt-0.5 text-[14px] text-mute">{body}</p>
      </div>
      {q.isPending ? null : form ? (
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (typed.trim()) add.mutate(typed)
          }}
        >
          <input
            type="email"
            inputMode="email"
            autoComplete="email"
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value)
              setProblem(null)
            }}
            placeholder={t("email.placeholder")}
            aria-label={t("email.field")}
            aria-invalid={problem !== null}
            // grows along the row only: in the phone's column, flex-1 would collapse its height
            className={cn(field, "min-w-0 sm:flex-1")}
          />
          <Button type="submit" size="lg" busy={add.isPending} disabled={!typed.trim()}>
            {t("email.add")}
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-rule bg-card px-4 py-3">
          <p className="flex min-w-0 items-center gap-2.5 text-[15px]">
            {now?.confirmed ? (
              <BadgeCheck className="size-4 shrink-0 text-delivered" aria-hidden />
            ) : (
              <MailCheck className="size-4 shrink-0 text-mute" aria-hidden />
            )}
            <span className="min-w-0">
              <span className="block truncate font-medium">{now?.address}</span>
              <span
                className={cn("block text-[13px]", now?.confirmed ? "text-delivered" : "text-mute")}
              >
                {now?.confirmed
                  ? t("email.confirmed")
                  : t("email.sent", { address: now?.address ?? "" })}
              </span>
            </span>
          </p>
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {!now?.confirmed ? (
              <Button
                variant="plain"
                busy={add.isPending}
                onClick={() => now && add.mutate(now.address)}
              >
                {t("email.resend")}
              </Button>
            ) : null}
            <Button
              variant="plain"
              onClick={() => {
                setTyped(now?.address ?? "")
                setEditing(true)
              }}
            >
              {t("email.change")}
            </Button>
            <Button variant="plain" busy={remove.isPending} onClick={() => remove.mutate()}>
              {t("email.remove")}
            </Button>
          </span>
        </div>
      )}
      {problem ? (
        <p role="alert" className="text-[14px] font-medium text-warning">
          {t(problem === "invalid" ? "email.invalid" : "email.tooMany")}
        </p>
      ) : null}
    </section>
  )
}
