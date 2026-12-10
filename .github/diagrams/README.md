# Diagrams

The README's diagrams are Mermaid sources here, drawn in Uchi's colours (`mermaid-light.json` on paper `#F2EFE9`, `mermaid-dark.json` on ink `#161617`).

Render each source in both themes (Mermaid CLI; pass `-p` with a Puppeteer config whose `executablePath` is a local Chrome if it can't find one):

```bash
for n in system bill-flow card-flow; do
  mmdc -i .github/diagrams/$n.mmd -o .github/assets/$n-light.png -c .github/diagrams/mermaid-light.json -b '#F2EFE9' -s 2
  mmdc -i .github/diagrams/$n.mmd -o .github/assets/$n-dark.png  -c .github/diagrams/mermaid-dark.json  -b '#161617' -s 2
done
```

The banner (`.github/assets/banner-*.png`, 2560×1280) is rendered from the live landing page's own elements by `.github/assets/src/render-banner.cjs`.
