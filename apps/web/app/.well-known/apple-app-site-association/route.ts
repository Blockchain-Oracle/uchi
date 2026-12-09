import { APPLE_TEAM_ID, IOS_BUNDLE_ID } from "@uchi/config"

/** iOS: the phone app shares this domain's passkeys and opens pay links, stickers and receipts. */
export function GET(): Response {
  const appId = `${APPLE_TEAM_ID}.${IOS_BUNDLE_ID}`
  return Response.json({
    webcredentials: { apps: [appId] },
    applinks: {
      details: [
        { appIDs: [appId], components: [{ "/": "/p/*" }, { "/": "/t/*" }, { "/": "/r/*" }] },
      ],
    },
  })
}
