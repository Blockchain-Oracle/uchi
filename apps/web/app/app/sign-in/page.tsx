import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { Suspense } from "react"
import { SignIn } from "@/components/app/pages/sign-in"

export const metadata: Metadata = { title: t("signin.title") }

export default function SignInPage() {
  return (
    <Suspense>
      <SignIn />
    </Suspense>
  )
}
