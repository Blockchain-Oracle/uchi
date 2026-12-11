// Renders the demo video's YouTube thumbnail and the README's demo cover from the live landing page's own
// elements (fonts, tokens, logo, receipt, card, globe), the same way as the banner, with Abu cut out from the film.
// node render-thumbnail.cjs <out-dir> <portrait.png (RGBA, cropped to the person)> [chrome path, with puppeteer-core]
const fs = require("node:fs")
const puppeteer = (() => {
  try {
    return require("puppeteer")
  } catch {
    return require("puppeteer-core")
  }
})()
const [out, portrait, chrome] = process.argv.slice(2)
const face = `data:image/png;base64,${fs.readFileSync(portrait).toString("base64")}`
;(async () => {
  const b = await puppeteer.launch({
    headless: "new",
    executablePath: chrome || undefined,
  })
  for (const play of [false, true]) {
    const p = await b.newPage()
    await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1.5 })
    await p.goto("https://uchipay.xyz", { waitUntil: "networkidle0" })
    await p.evaluate(
      (face, play) => {
        const q = (s) => document.querySelector(s)
        const [globe, receipt, card] = [...q("main figure > div").children]
        const pill = q("main p")
        const h1 = q("h1")
        const mark = [...document.querySelectorAll("a")].find(
          (a) =>
            /uchi/i.test(a.getAttribute("aria-label") || "") ||
            (a.querySelector("svg title")?.textContent || "").match(/uchi/i),
        )
        const style = document.createElement("style")
        style.textContent = `*{animation:none!important;transition:none!important}.rise{opacity:1!important;transform:none!important}
          html,body{margin:0;background:#161617!important}`
        document.head.appendChild(style)
        const root = document.createElement("div")
        root.id = "thumb"
        root.style.cssText = "width:1280px;height:720px;position:relative"
        root.innerHTML = `
          <div class="relative overflow-hidden bg-ink text-on-ink" style="width:100%;height:100%">
            <span aria-hidden class="dot-grid absolute inset-0"></span>
            <span aria-hidden class="pointer-events-none absolute inset-0" style="background:radial-gradient(ellipse 60% 80% at 74% 100%, color-mix(in oklab, var(--color-live) 38%, transparent), transparent 70%)"></span>
            <div id="right" class="absolute" style="right:0;top:0;width:700px;height:100%"></div>
            <div id="left" class="absolute" style="left:64px;top:56px;width:640px"></div>
          </div>`
        document.body.innerHTML = ""
        document.body.appendChild(root)
        const left = root.querySelector("#left")
        const right = root.querySelector("#right")
        if (mark) {
          const w = document.createElement("div")
          w.style.cssText = "height:52px;margin-bottom:40px"
          const m = mark.cloneNode(true)
          m.style.cssText = "display:inline-flex;transform:scale(2);transform-origin:left top"
          w.appendChild(m)
          left.appendChild(w)
        }
        const pl = pill.cloneNode(true)
        pl.style.cssText = "margin-top:0;transform:scale(1.25);transform-origin:left top"
        left.appendChild(pl)
        const hh = h1.cloneNode(true)
        hh.style.cssText =
          "text-align:left;font-size:78px;line-height:0.98;letter-spacing:-0.04em;margin-top:40px;width:660px;text-wrap:wrap"
        left.appendChild(hh)
        // the globe as a halo behind his head, Nigeria lit
        const g = globe.cloneNode(true)
        g.setAttribute("class", "")
        g.style.cssText = "position:absolute;width:640px;right:-20px;top:-28px;opacity:0.9"
        right.appendChild(g)
        const me = document.createElement("img")
        me.src = face
        me.style.cssText =
          "position:absolute;height:610px;right:6px;bottom:0;filter:drop-shadow(0 24px 48px rgba(0,0,0,0.45))"
        right.appendChild(me)
        const r = receipt.cloneNode(true)
        r.setAttribute("class", "")
        r.style.cssText =
          "position:absolute;width:330px;left:-20px;top:430px;transform:rotate(-6deg);z-index:3;box-shadow:0 30px 60px rgba(0,0,0,0.45)"
        right.appendChild(r)
        const c = card.cloneNode(true)
        c.setAttribute("class", "")
        c.style.cssText =
          "position:absolute;width:300px;left:-512px;top:486px;z-index:2;filter:drop-shadow(0 30px 40px rgba(0,0,0,0.5))"
        right.appendChild(c)
        if (play) {
          // as on the cover before it: the picture dimmed a little, the play button in the middle
          const dim = document.createElement("div")
          dim.style.cssText = "position:absolute;inset:0;background:rgba(10,10,10,0.22);z-index:4"
          root.appendChild(dim)
          const btn = document.createElement("div")
          btn.style.cssText =
            "position:absolute;left:388px;top:528px;width:136px;height:136px;border-radius:50%;background:var(--color-paper);display:grid;place-items:center;z-index:5;box-shadow:0 20px 50px rgba(0,0,0,0.45)"
          btn.innerHTML =
            '<svg width="54" height="62" viewBox="0 0 54 62" style="margin-left:8px"><path d="M0 0 L54 31 L0 62 Z" fill="var(--color-ink)"/></svg>'
          root.appendChild(btn)
        }
      },
      face,
      play,
    )
    await p.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))))
    await new Promise((r) => setTimeout(r, 800))
    const el = await p.$("#thumb")
    await el.screenshot({ path: `${out}/${play ? "demo-cover" : "thumbnail"}.png` })
    await p.close()
  }
  await b.close()
})()
