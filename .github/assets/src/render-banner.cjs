// Renders Uchi's README banner from the live landing page's own elements (fonts, tokens, receipt, card, globe).
// node render.cjs <out-dir>
const puppeteer = require("puppeteer")
const out = process.argv[2]
;(async () => {
  const b = await puppeteer.launch({ headless: "new" })
  for (const variant of ["light", "dark"]) {
    const p = await b.newPage()
    await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 })
    await p.goto("https://uchipay.xyz", { waitUntil: "networkidle0" })
    await p.evaluate((variant) => {
      const q = (s) => document.querySelector(s)
      const fig = q("main figure > div")
      const [globe, receipt, card] = [...fig.children]
      const pill = q("main p")
      const h1 = q("h1")
      const sub = q("main p.max-w-\\[600px\\]")
      const mark = [...document.querySelectorAll("a")].find(
        (a) =>
          /uchi/i.test(a.getAttribute("aria-label") || "") ||
          (a.querySelector("svg title")?.textContent || "").match(/uchi/i),
      )
      const style = document.createElement("style")
      style.textContent = `*{animation:none!important;transition:none!important}.rise{opacity:1!important;transform:none!important}
        html,body{margin:0;background:${variant === "light" ? "var(--color-paper)" : "#161617"}!important}`
      document.head.appendChild(style)
      const root = document.createElement("div")
      root.id = "banner"
      root.style.cssText = `width:1280px;height:640px;box-sizing:border-box;padding:${variant === "light" ? "12px" : "0"};background:${variant === "light" ? "var(--color-paper)" : "#161617"}`
      root.innerHTML = `
        <div class="relative overflow-hidden bg-ink text-on-ink" style="width:100%;height:100%;border-radius:${variant === "light" ? "28px" : "0"}">
          <span aria-hidden class="dot-grid absolute inset-0"></span>
          <span aria-hidden class="pointer-events-none absolute inset-0" style="background:radial-gradient(ellipse 55% 75% at 78% 100%, color-mix(in oklab, var(--color-live) 32%, transparent), transparent 70%)"></span>
          <div id="left" class="absolute" style="left:72px;top:64px;width:600px"></div>
          <div id="right" class="absolute" style="right:0;top:0;width:620px;height:100%"></div>
        </div>`
      document.body.innerHTML = ""
      document.body.appendChild(root)
      const left = root.querySelector("#left")
      const right = root.querySelector("#right")
      if (mark) {
        const w = document.createElement("div")
        w.style.cssText = "height:44px;margin-bottom:44px"
        const m = mark.cloneNode(true)
        m.style.cssText = "display:inline-flex;transform:scale(1.6);transform-origin:left top"
        w.appendChild(m)
        left.appendChild(w)
      }
      const pl = pill.cloneNode(true)
      pl.style.marginTop = "0"
      left.appendChild(pl)
      const hh = h1.cloneNode(true)
      hh.style.cssText =
        "text-align:left;font-size:64px;line-height:1.02;letter-spacing:-0.035em;margin-top:24px;text-wrap:balance"
      left.appendChild(hh)
      const ss = sub.cloneNode(true)
      ss.classList.remove("max-sm:hidden")
      ss.style.cssText =
        "text-align:left;margin:22px 0 0;max-width:520px;font-size:19px;line-height:29px"
      left.appendChild(ss)
      const url = document.createElement("p")
      url.textContent = "uchipay.xyz"
      url.style.cssText =
        "position:absolute;left:0;top:500px;font-family:var(--font-mono);font-size:15px;letter-spacing:0.04em;color:color-mix(in oklab,var(--color-on-ink) 55%,transparent)"
      left.appendChild(url)
      const g = globe.cloneNode(true)
      g.setAttribute("class", "")
      g.style.cssText = "position:absolute;width:540px;right:40px;top:40px;opacity:0.95"
      right.appendChild(g)
      const r = receipt.cloneNode(true)
      r.setAttribute("class", "")
      r.style.cssText =
        "position:absolute;width:320px;left:-30px;top:318px;transform:rotate(-5deg);z-index:2"
      right.appendChild(r)
      const c = card.cloneNode(true)
      c.setAttribute("class", "")
      c.style.cssText = "position:absolute;width:300px;right:28px;top:372px;z-index:1"
      right.appendChild(c)
    }, variant)
    await new Promise((r) => setTimeout(r, 800))
    const el = await p.$("#banner")
    await el.screenshot({ path: `${out}/banner-${variant}.png` })
    await p.close()
  }
  await b.close()
})()
