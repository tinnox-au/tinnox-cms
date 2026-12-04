#!/usr/bin/env bash
# Brings up the development stack in a Claude Code cloud session: a fresh Linux container for
# each session, with no Docker daemon running and all traffic through an egress proxy.
#   npm run cloud:up
# The same steps as "First-time setup" in README.md, each safe to run again:
#   1. npm ci, when node_modules is missing (the environment's setup script normally ran it);
#   2. starts the Docker daemon when none answers (also after the machine restarted, which can
#      happen between turns and stops every process: run this script again then);
#   3. npm run setup -- --quiet, which keeps an existing .env;
#   4. builds the media worker image (see below);
#   5. starts postgres, keycloak, mailpit and media-worker without --build, waits until healthy;
#   6. npm run db:migrate, npm run db:seed -- --second-org and npm run fixtures;
#   7. fetches the whole git history when the clone is shallow (cloud clones are), which
#      npm run scan:secrets and npm run check:migrations read, as CI's fetch-depth: 0 gives them.
#
# The media worker image behind the proxy (CCR_AGENT_PROXY_ENABLED=1): a build container can
# neither reach the proxy on the host's loopback nor trust its CA, so `npm run infra:up` fails
# at the worker's `npm ci` and `apk add` steps. This script builds the image from a copy of
# apps/media-worker/Dockerfile, written to a temporary directory, in which only those two RUN
# steps get the proxy's CA bundle as a bind mount (never a layer), on the host network, with the
# proxy passed as build arguments (which BuildKit does not keep in the image). It stops if the
# Dockerfile no longer has exactly those two lines, rather than build something else. Without
# the proxy it uses the usual compose build.
#
# Optional override: CLOUD_PROXY_CA   CA bundle of the proxy (default /root/.ccr/ca-bundle.crt)
#
# A developer machine and CI use `npm run infra:up` instead; this script is for cloud sessions.
set -euo pipefail

cd "$(dirname "$0")/.."

DC=(docker compose --env-file .env -f infra/docker-compose.yml --profile worker)
SERVICES=(postgres keycloak mailpit media-worker)
WORKER_DOCKERFILE=apps/media-worker/Dockerfile

step() { printf '\n== %s\n' "$*"; }

if [ ! -d node_modules ]; then
  step 'npm ci'
  npm ci --no-audit --no-fund
fi

step 'Docker daemon'
if docker info >/dev/null 2>&1; then
  echo 'already running'
else
  command -v dockerd >/dev/null || { echo 'dockerd not found; install Docker first' >&2; exit 2; }
  [ "$(id -u)" -eq 0 ] || { echo 'no Docker daemon answers and starting one needs root' >&2; exit 2; }
  # A cloud machine can restart between turns with /var/run kept: a pid file left by the last
  # daemon may then name another process, and dockerd waits for a containerd that is not there.
  if ! pgrep -x dockerd >/dev/null && ! pgrep -x containerd >/dev/null; then
    rm -f /var/run/docker.pid /var/run/docker/containerd/containerd.pid
  fi
  log="${TMPDIR:-/tmp}/dockerd.log"
  setsid nohup dockerd >"$log" 2>&1 </dev/null &
  for _ in $(seq 1 30); do
    docker info >/dev/null 2>&1 && break
    sleep 1
  done
  docker info >/dev/null 2>&1 || { echo "dockerd did not start; see $log" >&2; exit 1; }
  echo "started (log: $log)"
fi

step 'npm run setup -- --quiet'
npm run --silent setup -- --quiet

step 'Media worker image'
if [ "${CCR_AGENT_PROXY_ENABLED:-}" = '1' ]; then
  ca="${CLOUD_PROXY_CA:-/root/.ccr/ca-bundle.crt}"
  proxy="${HTTPS_PROXY:-${https_proxy:-}}"
  no_proxy_list="${NO_PROXY:-${no_proxy:-}}"
  [ -f "$ca" ] || { echo "proxy CA bundle $ca not found; set CLOUD_PROXY_CA" >&2; exit 2; }
  [ -n "$proxy" ] || { echo 'HTTPS_PROXY is not set' >&2; exit 2; }
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  mkdir "$work/ca"
  cp "$ca" "$work/ca/ca-bundle.crt"
  mount='--mount=type=bind,from=proxy_ca,source=ca-bundle.crt'
  sed -e "s|^RUN npm ci |RUN $mount,target=/tmp/proxy-ca.crt NODE_EXTRA_CA_CERTS=/tmp/proxy-ca.crt npm ci |" \
    -e "s|^RUN apk add |RUN $mount,target=/etc/ssl/certs/ca-certificates.crt apk add |" \
    "$WORKER_DOCKERFILE" >"$work/Dockerfile"
  changed="$(diff "$WORKER_DOCKERFILE" "$work/Dockerfile" | grep -c '^>' || true)"
  if [ "$changed" != '2' ]; then
    echo "$WORKER_DOCKERFILE no longer has one 'RUN npm ci' and one 'RUN apk add' line at the" >&2
    echo 'start of a line; update the sed expressions in this script to match it' >&2
    exit 1
  fi
  image="$("${DC[@]}" config --images media-worker)"
  docker buildx build --load --network host --build-context proxy_ca="$work/ca" \
    --build-arg HTTPS_PROXY="$proxy" --build-arg https_proxy="$proxy" \
    --build-arg NO_PROXY="$no_proxy_list" --build-arg no_proxy="$no_proxy_list" \
    -f "$work/Dockerfile" -t "$image" .
else
  "${DC[@]}" build media-worker
fi

step 'Services'
"${DC[@]}" up -d --wait "${SERVICES[@]}"

step 'npm run db:migrate'
npm run --silent db:migrate
step 'npm run db:seed -- --second-org'
npm run --silent db:seed -- --second-org
step 'npm run fixtures'
npm run --silent fixtures

if [ "$(git rev-parse --is-shallow-repository)" = 'true' ]; then
  step 'Whole git history'
  git fetch --quiet --unshallow origin
fi

printf '\nReady: %s are healthy, the database is migrated and seeded, fixtures are written.\n' \
  "${SERVICES[*]}"
