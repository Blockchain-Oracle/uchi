/** The public receipt's address: on the apex in production (uchipay.xyz/r/…), on this origin elsewhere. */
export function receiptUrl(slug: string): string {
  if (typeof window === "undefined") return `/r/${slug}`
  const { protocol, host } = window.location
  const apex = host.startsWith("app.") ? host.slice(4) : host
  return `${protocol}//${apex}/r/${slug}`
}
