import { t } from "@uchi/i18n"
import { starterOpen } from "@uchi/services"
import type { Metadata } from "next"
import { connection } from "next/server"
import { Suspense } from "react"
import { SignIn } from "@/components/app/pages/sign-in"
import { db } from "@/lib/server/db"

export function generateMetadata(): Metadata {
  return { title: t("signin.title") }
}

export default async function SignInPage() {
  await connection()
  // starter dollars are promised only while the treasury can pay them
  const starter = await starterOpen(db())
  return (
    <Suspense>
      <SignIn starter={starter} />
    </Suspense>
  )
}
