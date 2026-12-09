"use client"
import { Missing } from "@/components/app/pages/system"
import { useHref } from "@/lib/app/base"

export default function AppNotFound() {
  const href = useHref()
  return <Missing home={href("/")} pay={href("/pay")} />
}
