# syntax=docker/dockerfile:1
# The data fetcher (CMS-3; docs/portal-v2/stage-c-outside-data-apps.md). Build context: the
# repository root.
#   infra/deploy/build-image.sh data-fetcher <tag>
#
# The image contains only the data fetcher's source, the shared contract schemas and their one
# runtime dependency (zod). No HTTP client package, no parser, no shell tool that fetches: Node's
# own https, with Node's own certificate list. It holds no secret. It is run with a read-only
# root, all capabilities dropped and its own user, on a network of its own behind the server's
# firewall (infra/deploy/compose.data-fetcher.yml, infra/deploy/data-fetcher/).
# Base: Node.js 24 (LTS) on Alpine 3.24, pinned by tag and digest, as the media worker's.

FROM node:24.24.0-alpine3.24@sha256:0a86784c21bbebb1d901d01fcfb06659da580c0d7e81a712d93e4fa2fb3a89f0 AS deps
WORKDIR /app
# Only manifests: the lockfile decides every version. Install scripts are not run.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/data-fetcher/package.json apps/data-fetcher/
COPY apps/media-worker/package.json apps/media-worker/
COPY apps/portal/package.json apps/portal/
COPY apps/player-supervisor/package.json apps/player-supervisor/
COPY apps/player-web/package.json apps/player-web/
COPY apps/wayfinding-web/package.json apps/wayfinding-web/
COPY packages/app-render/package.json packages/app-render/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/delivery/package.json packages/delivery/
COPY packages/domain/package.json packages/domain/
COPY packages/player-state/package.json packages/player-state/
COPY packages/storage/package.json packages/storage/
COPY tests/package.json tests/
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
      --workspace @tinnox/data-fetcher --workspace @tinnox/contracts --include-workspace-root=false \
 && rm -rf /root/.npm

FROM node:24.24.0-alpine3.24@sha256:0a86784c21bbebb1d901d01fcfb06659da580c0d7e81a712d93e4fa2fb3a89f0 AS runtime
# The base image's own packages (OpenSSL above all: this process speaks TLS to the internet) are
# brought up to Alpine's fixes: the pinned digest keeps them as old as the day the image was made.
# npm and its friends are removed: nothing is installed at run time.
RUN apk upgrade --no-cache \
 && addgroup -S -g 10004 fetcher \
 && adduser -S -D -H -u 10004 -G fetcher -s /sbin/nologin fetcher \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* \
           /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages/contracts ./packages/contracts
COPY apps/data-fetcher/package.json ./apps/data-fetcher/package.json
COPY apps/data-fetcher/src ./apps/data-fetcher/src
# The data fetcher imports @tinnox/contracts as TypeScript source. Node strips types natively
# for files outside node_modules, so the package is linked exactly as npm workspaces link it.
RUN mkdir -p node_modules/@tinnox \
 && rm -rf node_modules/@tinnox/contracts \
 && ln -s ../../packages/contracts node_modules/@tinnox/contracts
# NODE_ENV is "production" here and again in the data fetcher's compose file: fixture mode needs
# exactly "test". NODE_OPTIONS is the one value the data fetcher starts with
# (apps/data-fetcher/src/config.ts).
ENV NODE_ENV=production \
    HOME=/tmp \
    NODE_OPTIONS=--max-old-space-size=64
USER 10004:10004
ENTRYPOINT ["node", "--disable-warning=ExperimentalWarning", "apps/data-fetcher/src/main.ts"]
