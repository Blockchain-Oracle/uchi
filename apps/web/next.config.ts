import type { NextConfig } from "next"

const config: NextConfig = {
  output: "standalone",
  // The monorepo root, so the standalone build traces workspace packages.
  outputFileTracingRoot: new URL("../../", import.meta.url).pathname,
  // Workspace packages ship TypeScript source.
  transpilePackages: [
    "@uchi/api",
    "@uchi/chain",
    "@uchi/config",
    "@uchi/core",
    "@uchi/db",
    "@uchi/i18n",
    "@uchi/providers",
    "@uchi/services",
  ],
  // server-only libraries with their own runtime loading: required at run time, not bundled
  serverExternalPackages: ["pg-boss", "postgres", "@simplewebauthn/server"],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ]
  },
}

export default config
