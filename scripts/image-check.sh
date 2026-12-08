#!/usr/bin/env bash
# The API as it ships, tested (CMS-39). Run by the shipped-image job of .github/workflows/ci.yml.
#   scripts/image-check.sh
# Needs `npm ci`, `npm run setup` and PostgreSQL, Keycloak and Mailpit from
# infra/docker-compose.yml, healthy. Linux only: the containers use the host's network, so
# the API reaches PostgreSQL and Keycloak at the same loopback addresses as the browser-side
# client does (the issuer in a token must be the issuer the API discovered).
#
# It migrates and seeds the development database named in .env and listens on port 4000:
# run it on a CI runner, or on a machine whose development stack nobody else is using.
#
# What it does, each step with the images Deploy pushes, built by the same command
# (infra/deploy/build-image.sh):
#   1. builds the API, release and media worker images;
#   2. applies the migrations with the release image, started with release.sh's options;
#   3. seeds the database and makes the sample media (development tools, on the runner);
#   4. starts the API image and the worker image with the options of infra/deploy/compose.yml
#      (read-only, non-root, no capabilities, named volumes for media and jobs), and waits
#      until the image's own HEALTHCHECK says healthy and /readyz sees the database and
#      the worker;
#   5. runs apps/api/scripts/live-check.mjs against the container: the real Keycloak
#      sign-in, CSRF and origin refusals, pairing, uploads inspected by the worker, playlists,
#      publishing, the manifest, signed media URLs, heartbeats, revocation, the audit trail
#      and sign-out;
#   6. stops the API and requires a clean exit (0) within the stop timeout.
# On any failure it prints the containers' logs. The API prints no secret (config.ts names
# variables only); the logs are those of a run with per-run development secrets anyway.
#
# Two settings differ from a deployed server, both on purpose: NODE_ENV is .env's
# `development`, because CI has no https issuer or origins and production mode refuses
# them (the production refusals are tests/integration/production-refusal.test.ts), and the
# listener is on 127.0.0.1, because the host's network is shared.
set -euo pipefail

cd "$(dirname "$0")/.."
[ -f .env ] || { echo '.env not found: run npm run setup first' >&2; exit 2; }

readonly TAG=image-check
readonly API_IMAGE="tinnox-cms-api:$TAG"
readonly RELEASE_IMAGE="tinnox-cms-release:$TAG"
readonly WORKER_IMAGE="tinnox-cms-media-worker:$TAG"
readonly API=tinnox-cms-image-check-api
readonly WORKER=tinnox-cms-image-check-worker
readonly MEDIA_VOLUME=tinnox-cms-image-check-media
readonly JOBS_VOLUME=tinnox-cms-image-check-jobs
readonly ORIGIN=http://localhost:4000
work=$(mktemp -d)

step() { printf '\n== %s ==\n' "$*"; }
fail() { echo "::error::$*" >&2; exit 1; }

finish() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    for name in "$API" "$WORKER"; do
      if docker inspect "$name" >/dev/null 2>&1; then
        echo "---- log of $name (last 200 lines)"
        docker logs --tail 200 "$name" 2>&1 || true
      fi
    done
  fi
  docker rm -f "$API" "$WORKER" >/dev/null 2>&1 || true
  docker volume rm "$MEDIA_VOLUME" "$JOBS_VOLUME" >/dev/null 2>&1 || true
  rm -rf "$work"
  exit "$status"
}
trap finish EXIT

# A value of the root .env, exactly as written (setup-dev.mjs writes no quotes).
env_value() { grep -E "^$1=" .env | head -n 1 | cut -d= -f2-; }

step 'build the images as Deploy does'
infra/deploy/build-image.sh api "$API_IMAGE"
infra/deploy/build-image.sh release "$RELEASE_IMAGE"
infra/deploy/build-image.sh media-worker "$WORKER_IMAGE"

step 'migrations, with the release image'
# As release.sh hands it over: the connection string as a read-only file, nothing in the
# environment. World-readable here because the runner cannot give it to uid 10002; it is
# this run's development password for a database on loopback.
migrator_url=$(env_value DATABASE_MIGRATOR_URL)
[ -n "$migrator_url" ] || fail 'DATABASE_MIGRATOR_URL is not in .env'
printf '%s' "$migrator_url" >"$work/migrator-url"
chmod 0444 "$work/migrator-url"
docker run --rm --name tinnox-cms-image-check-migrate --network host \
  --read-only --user 10002:10002 --cap-drop ALL --security-opt no-new-privileges:true \
  --pids-limit 128 --memory 512m \
  --tmpfs /tmp:rw,noexec,nosuid,nodev,size=16m \
  --volume "$work/migrator-url:/run/secrets/migrator-url:ro" \
  --env DATABASE_MIGRATOR_URL_FILE=/run/secrets/migrator-url \
  "$RELEASE_IMAGE"

step 'seed and sample media (development tools on the runner)'
npm run --silent db:seed
TINNOX_WORKER_IMAGE="$WORKER_IMAGE" npm run --silent fixtures

step 'the API settings: the names the image reads, from .env'
# The image itself says which names it reads (RUNTIME_ENV_NAMES), so the settings file holds
# those and nothing else, as on a server. The image's own paths and port stay; the host and
# the callback are set below.
docker run --rm --network none --entrypoint node "$API_IMAGE" \
  --disable-warning=ExperimentalWarning --input-type=module -e \
  "const { RUNTIME_ENV_NAMES } = await import('/app/apps/api/src/config.ts'); console.log(RUNTIME_ENV_NAMES.join('\n'))" \
  >"$work/names"
grep -qx DATABASE_URL "$work/names" || fail 'the image did not list its setting names'
: >"$work/api.env"
while IFS= read -r name; do
  case "$name" in API_HOST | API_PORT | MEDIA_ROOT | MEDIA_JOBS_DIR | OIDC_REDIRECT_URI) continue ;; esac
  if grep -qE "^$name=" .env; then printf '%s=%s\n' "$name" "$(env_value "$name")" >>"$work/api.env"; fi
done <"$work/names"
# The second redirect URI the development realm registers, so the callback reaches the API
# without the portal's proxy (live-check.mjs).
printf 'API_HOST=127.0.0.1\nOIDC_REDIRECT_URI=%s/api/auth/callback\n' "$ORIGIN" >>"$work/api.env"
echo "$(wc -l <"$work/api.env" | tr -d ' ') settings"

step 'start the API image'
docker volume create "$MEDIA_VOLUME" >/dev/null
docker volume create "$JOBS_VOLUME" >/dev/null
docker run --detach --name "$API" --network host \
  --read-only --user 10002:10002 --cap-drop ALL --security-opt no-new-privileges:true \
  --pids-limit 256 --memory 768m --init --stop-timeout 20 \
  --tmpfs /tmp:rw,noexec,nosuid,nodev,size=64m \
  --env-file "$work/api.env" \
  --volume "$MEDIA_VOLUME:/data/media" --volume "$JOBS_VOLUME:/data/jobs" \
  "$API_IMAGE" >/dev/null
health=starting
for _ in $(seq 1 45); do
  state=$(docker inspect --format '{{.State.Status}}' "$API")
  [ "$state" = running ] || fail "the API container is $state, not running"
  health=$(docker inspect --format '{{.State.Health.Status}}' "$API")
  [ "$health" = healthy ] && break
  sleep 2
done
[ "$health" = healthy ] || fail "the API container's HEALTHCHECK says $health after 90 s"
echo 'the API container is healthy'

step 'start the media worker image'
# After the API, as in compose.yml: the API makes inbox and outbox with the worker's modes.
docker run --detach --name "$WORKER" --network none \
  --read-only --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges:true \
  --pids-limit 128 --memory 768m --memory-swap 768m --cpus 1.0 --init \
  --tmpfs /tmp:rw,noexec,nosuid,nodev,size=256m,mode=1777 \
  --env MEDIA_JOBS_DIR=/jobs --env NODE_ENV=production \
  --volume "$JOBS_VOLUME:/jobs:rw" \
  "$WORKER_IMAGE" >/dev/null
ready=''
for _ in $(seq 1 30); do
  ready=$(curl --silent --max-time 5 "$ORIGIN/readyz" || true)
  case "$ready" in *'"database":true'*'"mediaWorker":true'*) break ;; esac
  sleep 2
done
case "$ready" in
  *'"status":"ready"'*'"database":true'*'"mediaWorker":true'*) echo "readyz: $ready" ;;
  *) fail "readyz did not see the database and the worker within 60 s: ${ready:-no answer}" ;;
esac

step 'live check against the container'
LIVE_API_ORIGIN="$ORIGIN" node apps/api/scripts/live-check.mjs

step 'stop the API'
docker stop "$API" >/dev/null
code=$(docker inspect --format '{{.State.ExitCode}}' "$API")
[ "$code" = 0 ] || fail "the API exited with $code on SIGTERM"
echo 'the API stopped cleanly'
echo
echo 'The shipped API image passed.'
