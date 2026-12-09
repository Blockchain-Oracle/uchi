import { APP_ORIGIN } from "@uchi/config"
import { headers } from "next/headers"
import { Missing } from "@/components/app/pages/system"

/** Outside the app (the site, a receipt address that isn't one): home is the site, paying is on the app. */
export default async function NotFound() {
  const host = (await headers()).get("host") ?? ""
  const app = host.endsWith("uchipay.xyz") ? APP_ORIGIN : "/app"
  return (
    <main className="min-h-dvh bg-paper">
      <Missing home="/" pay={`${app}/pay`} />
    </main>
  )
}
