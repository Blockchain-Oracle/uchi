# Uchi indexer (Ponder over Aevum HTTPS). Ponder runs the TypeScript source through Vite at start; no build step.
# Build context: the repo root.
FROM node:24-alpine AS base
RUN corepack enable && apk add --no-cache libc6-compat
WORKDIR /repo

FROM base AS prune
COPY . .
RUN npm install -g turbo@2.11.14
RUN turbo prune @uchi/indexer --docker

# The pruned install keeps workspace packages as symlinks, which Vite transforms (pnpm deploy would break that).
FROM base AS run
COPY --from=prune /repo/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=prune /repo/out/full/ .
ARG SOURCE_COMMIT=unknown
# One schema per build: Ponder refuses a schema used by a different build. The views schema `ponder` always points
# at the newest build that has caught up, switched in one transaction (research/s02-libraries.md §1f, §1i).
ENV NODE_ENV=production DATABASE_SCHEMA=i_${SOURCE_COMMIT} DATABASE_VIEWS_SCHEMA=ponder PORT=42069
WORKDIR /repo/apps/indexer
# Ponder writes its generated types and its .ponder folder here at start
RUN chown -R node:node /repo/apps/indexer
USER node
EXPOSE 42069
# /ready turns 200 once the backfill is done, so the old container serves until then
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=80 CMD wget -qO- http://127.0.0.1:42069/ready || exit 1
# Ponder's own binary, not `pnpm exec`: pnpm 11 checks the install at start and writes into /repo, which node can't
CMD ["./node_modules/.bin/ponder", "start"]
