"use client"
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query"
import type { Me } from "@uchi/api"
import { type ReactNode, useState } from "react"
import { AppBaseProvider } from "@/lib/app/base"
import { api, keys } from "@/lib/app/client"
import { useLive } from "@/lib/app/live"

export function Providers({ base, me, children }: { base: string; me: Me; children: ReactNode }) {
  const [client] = useState(() => {
    const c = new QueryClient({
      defaultOptions: { queries: { staleTime: 5_000, refetchOnWindowFocus: true, retry: 1 } },
    })
    c.setQueryData(keys.me, me)
    return c
  })
  return (
    <QueryClientProvider client={client}>
      <AppBaseProvider base={base}>
        <AccountLive />
        {children}
      </AppBaseProvider>
    </QueryClientProvider>
  )
}

export function useMe() {
  return useQuery({ queryKey: keys.me, queryFn: api.me, refetchInterval: 30_000 })
}

/**
 * The signed-in balance and starter dollars, live: the account's stream, with polling when it drops. Any change to a
 * payment, a card or a purchase refreshes what is open.
 */
function AccountLive() {
  const qc = useQueryClient()
  const me = useMe().data
  useLive(
    me?.signedIn ? "account=1" : null,
    (e) => {
      if (e.type === "account") qc.setQueryData(keys.me, e.me)
      void qc.invalidateQueries({ queryKey: keys.payments })
      void qc.invalidateQueries({ queryKey: keys.cards })
      void qc.invalidateQueries({ queryKey: ["card"] })
      void qc.invalidateQueries({ queryKey: ["purchase"] })
      void qc.invalidateQueries({ queryKey: keys.notices })
      void qc.invalidateQueries({ queryKey: ["activity"] })
      void qc.invalidateQueries({ queryKey: keys.autos })
      void qc.invalidateQueries({ queryKey: ["auto"] })
      void qc.invalidateQueries({ queryKey: keys.sends })
    },
    { poll: () => qc.invalidateQueries({ queryKey: keys.me }) },
  )
  return null
}
