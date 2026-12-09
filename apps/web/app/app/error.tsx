"use client"
import { Broke } from "@/components/app/pages/system"

export default function AppError({ reset }: { error: Error; reset: () => void }) {
  return <Broke retry={reset} />
}
