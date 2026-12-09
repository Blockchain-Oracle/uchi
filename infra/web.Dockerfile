# Uchi web (Next.js standalone). Build context: the repo root.
FROM node:24-alpine AS base
RUN corepack enable && apk add --no-cache libc6-compat
WORKDIR /repo

# Keep only the web app and the workspace packages it uses, so unrelated changes reuse the cache.
FROM base AS prune
COPY . .
RUN npm install -g turbo@2.11.14
RUN turbo prune @uchi/web --docker

FROM base AS build
COPY --from=prune /repo/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=prune /repo/out/full/ .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm turbo build --filter=@uchi/web

FROM node:24-alpine AS run
RUN apk add --no-cache curl && addgroup -S app && adduser -S app -G app
WORKDIR /app
# Coolify passes the deployed commit as a build argument.
ARG SOURCE_COMMIT=unknown
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 SOURCE_COMMIT=$SOURCE_COMMIT
COPY --from=build --chown=app:app /repo/apps/web/.next/standalone ./
COPY --from=build --chown=app:app /repo/apps/web/.next/static ./apps/web/.next/static
# Standalone output leaves out public/ (the logos): copy it beside server.js.
COPY --from=build --chown=app:app /repo/apps/web/public ./apps/web/public
USER app
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=4 CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "apps/web/server.js"]
