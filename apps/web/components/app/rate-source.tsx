import { EXCHANGE_RATE_HOME } from "@uchi/config"
import { rateSource } from "@/lib/app/format"

/** Where a rate came from. ExchangeRate-API's open terms ask for a link to it wherever its rates show. */
export function RateSource({ source }: { source: string }) {
  const name = rateSource(source)
  if (source !== "exchangerate-api") return <>{name}</>
  return (
    <a
      href={EXCHANGE_RATE_HOME}
      target="_blank"
      rel="noreferrer"
      className="underline decoration-rule underline-offset-2 hover:text-ink"
    >
      {name}
    </a>
  )
}
