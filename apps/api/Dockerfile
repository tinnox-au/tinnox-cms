# syntax=docker/dockerfile:1
# API image for a deployed environment (docs/deployment-plan-2026-11-24.md, section 3.5).
# Build context: the repository root. Deploy and CI build it with infra/deploy/build-image.sh,
# which holds the target and arguments of each image:
#   infra/deploy/build-image.sh api tinnox-cms-api
#
# The image contains the API source, the five shared packages it imports and their
# production dependencies. It contains no secret, no migration, no script and no
# development tool: the migrator's credentials never reach it (AGENTS.md, section 1), and
# every setting arrives through the environment at start.
#
# A second image is built from the same file, for a release on a server:
#   infra/deploy/build-image.sh release tinnox-cms-release
# It adds the migrations, the migration command, the server's compose file and the release
# script to the same code, and runs the migrations when started. Only the release step
# runs it, with the migrator's connection string and nothing else (infra/deploy/release.sh).
# Node runs the TypeScript source directly, as the media worker's image does: the
# repository allows only erasable syntax (tsconfig.base.json), so there is no build step.
# Because what Node 24 loads here is not what the tests load (vitest and tsx on the Node of
# .nvmrc), CI tests this image as built (CMS-39): its shipped-image job builds the runtime
# and release targets with Deploy's own command (infra/deploy/build-image.sh), on arm64,
# and runs the live check through the running container (scripts/image-check.sh). The
# provision target below is tested by no job.
# Base: the same Node.js 24 (LTS) on Alpine 3.24 as the media worker, pinned by tag and digest.

FROM node:24.24.0-alpine3.24@sha256:0a86784c21bbebb1d901d01fcfb06659da580c0d7e81a712d93e4fa2fb3a89f0 AS deps
WORKDIR /app
# Only manifests: the lockfile decides every version. Install scripts are not run.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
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
      --workspace @tinnox/api --workspace @tinnox/contracts --workspace @tinnox/db \
      --workspace @tinnox/delivery --workspace @tinnox/domain --workspace @tinnox/storage \
      --include-workspace-root=false \
 && rm -rf /root/.npm

FROM node:24.24.0-alpine3.24@sha256:0a86784c21bbebb1d901d01fcfb06659da580c0d7e81a712d93e4fa2fb3a89f0 AS base
RUN addgroup -S -g 10002 api \
 && adduser -S -D -H -u 10002 -G api -s /sbin/nologin api \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* \
           /usr/local/bin/yarn /usr/local/bin/yarnpkg \
 && mkdir -p /data/media /data/jobs /etc/ssl/rds \
 && chown 10002:10002 /data/media /data/jobs
# The certificate authorities of Amazon RDS in Sydney, so a connection string can say
# sslmode=verify-full&sslrootcert=/etc/ssl/rds/ap-southeast-2-bundle.pem. RDS refuses
# connections without TLS, and Node does not trust these authorities by itself. The
# checksum fails the build when AWS changes the bundle: read the new one, then update it.
# The directory is made above: ADD would give a directory it creates the file's mode.
ADD --chmod=0444 --checksum=sha256:d73890748b5a95551800df8a6f07c9c800e32ed34da7e6c9505918bf8ac2398b \
    https://truststore.pki.rds.amazonaws.com/ap-southeast-2/ap-southeast-2-bundle.pem \
    /etc/ssl/rds/ap-southeast-2-bundle.pem
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/api/src ./apps/api/src
COPY packages/contracts ./packages/contracts
COPY packages/db ./packages/db
COPY packages/delivery ./packages/delivery
COPY packages/domain ./packages/domain
COPY packages/storage ./packages/storage
# The API imports the shared packages as TypeScript source. Node strips types only for
# files outside node_modules, so each package is linked exactly as npm workspaces link it.
RUN mkdir -p node_modules/@tinnox \
 && for p in contracts db delivery domain storage; do \
      rm -rf "node_modules/@tinnox/$p" && ln -s "../../packages/$p" "node_modules/@tinnox/$p"; \
    done
# API_HOST: the listener must be reachable from the reverse proxy's container. The two
# paths are the mount points of the media volume and of the job exchange shared with the
# media worker.
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=4000 \
    MEDIA_ROOT=/data/media \
    MEDIA_JOBS_DIR=/data/jobs \
    HOME=/tmp
USER 10002:10002

# The release image: the same code with what a release needs beside it.
FROM base AS release
COPY db/migrations ./db/migrations
COPY scripts/migrate.ts ./scripts/migrate.ts
COPY scripts/lib/env.ts ./scripts/lib/env.ts
COPY infra/deploy/compose.yml infra/deploy/compose.data-fetcher.yml infra/deploy/release.sh ./infra/deploy/
# The firewall around the data fetcher, for the person who installs it on a server and for
# release.sh, which compares the server's rules with these (CMS-3).
COPY infra/deploy/data-fetcher ./infra/deploy/data-fetcher
ENTRYPOINT ["node", "--disable-warning=ExperimentalWarning", "scripts/migrate.ts"]

# The provisioning image: the same code with TINNOX's membership provisioning tool
# (scripts/provision-member.ts), its player-update tool (scripts/player-update.ts), its
# per-organisation feature switch (scripts/org-feature.ts, CMS-18) and the deletion of a departed
# customer's data (scripts/org-delete.ts, CMS-195). It is
# built where a person runs a tool (infra/aws/provision.sh, in their CloudShell) and is pushed
# nowhere: no server has it.
#   docker build -f apps/api/Dockerfile --target provision -t tinnox-cms-provision .
FROM base AS provision
COPY scripts/provision-member.ts scripts/player-update.ts scripts/org-feature.ts scripts/org-delete.ts ./scripts/
COPY scripts/lib/closed-organisation.ts scripts/lib/env.ts scripts/lib/idp.ts scripts/lib/provision.ts scripts/lib/licence-offers.ts scripts/lib/licence-records.ts scripts/lib/licence-terms.ts scripts/lib/provision-args.ts scripts/lib/player-update.ts scripts/lib/org-feature.ts scripts/lib/org-delete.ts scripts/lib/org-delete-args.ts scripts/lib/org-delete-clock.ts scripts/lib/org-delete-tables.ts scripts/lib/sigv4.ts ./scripts/lib/
ENTRYPOINT ["node", "--disable-warning=ExperimentalWarning", "scripts/provision-member.ts"]

# The API image. It is the last stage, so a build without --target makes it.
FROM base AS runtime
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.API_PORT||4000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["node", "--disable-warning=ExperimentalWarning", "apps/api/src/main.ts"]
