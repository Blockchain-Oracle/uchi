# Uchi card gateway (answers the card issuer within 4.5 s). Node runs its TypeScript directly. Build context: the repo root.
FROM node:24-alpine AS base
RUN corepack enable && apk add --no-cache libc6-compat
WORKDIR /repo

# Only the gateway and the workspace packages it uses.
FROM base AS prune
COPY . .
RUN npm install -g turbo@2.11.14
RUN turbo prune @uchi/gateway --docker

# Workspace packages stay symlinks to their TypeScript source (Node won't strip types inside node_modules).
FROM base AS run
RUN apk add --no-cache curl
COPY --from=prune /repo/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=prune /repo/out/full/ .
ARG SOURCE_COMMIT=unknown
ENV NODE_ENV=production PORT=3500 SOURCE_COMMIT=$SOURCE_COMMIT
USER node
EXPOSE 3500
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=4 CMD curl -fsS http://127.0.0.1:3500/health || exit 1
CMD ["node", "apps/gateway/src/main.ts"]
