#!/usr/bin/env bash
# Builds one of the five images of a deployed environment, from the repository root.
#   infra/deploy/build-image.sh <api|release|media-worker|data-fetcher|web> <tag>
#
# The one place that says how each image is built. Deploy (.github/workflows/deploy.yml)
# builds what it pushes with it, and CI's shipped-image job (.github/workflows/ci.yml,
# scripts/image-check.sh) builds the API, release and worker images it tests with it, so
# what CI tests is built by the same recipe as what ships: same Dockerfile, same target, same
# arguments, on the same architecture (arm64). The same recipe, not the same bytes: Deploy
# builds again. The base images, the lockfile, the RDS bundle and the worker's ffmpeg and poppler
# are pinned; the worker's other Alpine packages (its base image's own, which are upgraded, the
# libraries of ffmpeg and poppler, and the tools that build poppler) are not, and may differ
# between the two builds.
#
# The web image needs API_PUBLIC_ORIGIN in the environment: the player's build carries it.
set -euo pipefail
cd "$(dirname "$0")/../.."

[ "$#" -eq 2 ] || {
  echo 'usage: infra/deploy/build-image.sh <api|release|media-worker|data-fetcher|web> <tag>' >&2
  exit 2
}
image=$1
tag=$2

case "$image" in
  api) args=(--file apps/api/Dockerfile --target runtime) ;;
  release) args=(--file apps/api/Dockerfile --target release) ;;
  media-worker) args=(--file apps/media-worker/Dockerfile) ;;
  data-fetcher) args=(--file apps/data-fetcher/Dockerfile) ;;
  web)
    : "${API_PUBLIC_ORIGIN:?API_PUBLIC_ORIGIN is required for the web image}"
    args=(--file infra/deploy/Dockerfile.web --build-arg "API_PUBLIC_ORIGIN=$API_PUBLIC_ORIGIN")
    ;;
  *)
    echo "unknown image: $image" >&2
    exit 2
    ;;
esac

exec docker build --pull --tag "$tag" "${args[@]}" .
