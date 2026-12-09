import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { Gallery } from "@/components/app/dev/gallery"
import { viewer } from "@/lib/server/session"

export const metadata: Metadata = { title: "Kit", robots: { index: false } }

/** The kit gallery: open while developing; in production only for the addresses in OPERATOR_ADDRESSES. */
export default async function Dev() {
  if (process.env.NODE_ENV === "production") {
    const v = await viewer().catch(() => null)
    const operators = (process.env.OPERATOR_ADDRESSES ?? "")
      .toLowerCase()
      .split(",")
      .filter(Boolean)
    if (!v || !operators.includes(v.address.toLowerCase())) notFound()
  }
  return <Gallery />
}
