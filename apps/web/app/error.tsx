"use client"
import { Broke } from "@/components/app/pages/system"

export default function SiteError({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="min-h-dvh bg-paper">
      <Broke retry={reset} />
    </main>
  )
}
