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
# One schema per build: Ponder refuses a schema used by a different build. Its name is a hash of the source this image
# indexes with (the indexer and the packages it reads, contract addresses included), made here rather than from a
# commit the platform may not pass. The views schema `ponder` always points at the newest build that has caught up,
# switched in one transaction (research/s02-libraries.md §1f, §1i).
RUN find apps/indexer packages -type f -not -path '*/node_modules/*' | LC_ALL=C sort | xargs sha256sum \
  | sha256sum | cut -c1-12 > /repo/.schema
ENV NODE_ENV=production DATABASE_VIEWS_SCHEMA=ponder PORT=42069
WORKDIR /repo/apps/indexer
# Ponder writes its generated types and its .ponder folder here at start
RUN chown -R node:node /repo/apps/indexer
USER node
EXPOSE 42069
# /ready turns 200 once the backfill is done, so the old container serves until then
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=80 CMD wget -qO- http://127.0.0.1:42069/ready || exit 1
# Ponder's own binary, not `pnpm exec`: pnpm 11 checks the install at start and writes into /repo, which node can't.
# `exec` leaves Ponder as the container's first process, so it gets the stop signal.
CMD ["sh", "-c", "DATABASE_SCHEMA=i_$(cat /repo/.schema) exec ./node_modules/.bin/ponder start"]
