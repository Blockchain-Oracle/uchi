// Uchi's service worker: shows a push (its title, body and the app path to open) and opens that path on a tap.
// Nothing else: no caching, no fetch handling. Pushes never carry a token, a PIN or a card number.
self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()))

self.addEventListener("push", (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }
  const href =
    typeof data.href === "string" && data.href.startsWith(self.location.origin) ? data.href : "/"
  event.waitUntil(
    self.registration.showNotification(data.title || "Uchi", {
      body: data.body || "",
      tag: data.tag || undefined,
      icon: "/icon.svg",
      badge: "/icon.svg",
      data: { href },
    }),
  )
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const href = (event.notification.data && event.notification.data.href) || "/"
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url === href && "focus" in c) return c.focus()
      }
      return self.clients.openWindow(href)
    }),
  )
})
