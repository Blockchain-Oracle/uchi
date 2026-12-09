# Uchi worker (deliveries, refunds, sweeps, rates). Node runs its TypeScript directly. Build context: the repo root.
FROM node:24-alpine AS base
RUN corepack enable && apk add --no-cache libc6-compat
WORKDIR /repo

# Only the worker and the workspace packages it uses.
FROM base AS prune
COPY . .
RUN npm install -g turbo@2.11.14
RUN turbo prune @uchi/worker --docker

# Workspace packages stay symlinks to their TypeScript source (Node won't strip types inside node_modules).
FROM base AS run
RUN apk add --no-cache curl
COPY --from=prune /repo/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=prune /repo/out/full/ .
ARG SOURCE_COMMIT=unknown
ENV NODE_ENV=production PORT=3400 SOURCE_COMMIT=$SOURCE_COMMIT
USER node
EXPOSE 3400
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=4 CMD curl -fsS http://127.0.0.1:3400/health || exit 1
CMD ["node", "apps/worker/src/main.ts"]
