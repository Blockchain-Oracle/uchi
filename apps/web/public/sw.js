// Uchi's service worker: shows a push (its title, body and the app path to open) and opens that path on a tap, and
// shows the offline page when a page can't be reached. It caches that one static page only: never an app page, an
// API answer or anything with a person's data in it. Pushes never carry a token, a PIN or a card number.
const OFFLINE_CACHE = "uchi-offline-v1"
const OFFLINE_PAGE = "/offline.html"

self.addEventListener("install", (event) =>
  event.waitUntil(
    caches
      .open(OFFLINE_CACHE)
      .then((c) => c.add(new Request(OFFLINE_PAGE, { cache: "reload" })))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  ),
)

self.addEventListener("activate", (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== OFFLINE_CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  ),
)

// a page load that fails because the network is gone shows the offline page; everything else goes straight through
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return
  event.respondWith(
    fetch(event.request).catch(() =>
      caches.match(OFFLINE_PAGE).then((page) => page || Response.error()),
    ),
  )
})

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
