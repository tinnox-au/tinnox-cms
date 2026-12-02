# The build host for the player image: Debian 13 (trixie) with Raspberry Pi's rpi-image-gen
# at a pinned commit and its host dependencies. build.sh builds it with no build context
# (`docker build - < Dockerfile`), so nothing from the repository enters it, and runs it
# privileged (README.md, "Why the container is privileged").
#
# On an arm64 host (an Apple silicon Mac, GitHub's ubuntu-24.04-arm runners) the build is
# native. On x86-64 it needs QEMU user emulation, which rpi-image-gen supports but which is
# untested here.

# debian:trixie, the multi-architecture index as published on 23 November 2026.
FROM debian:trixie@sha256:3cda3ca472ce45507a5109c6a3907093e24d9ae67d55954c9a07a45665dafba2

# rpi-image-gen v2.9.0 (23 October 2026). To move it: change the commit, rebuild both
# variants, and check the partition table and fstab as README.md says.
ARG RPI_IMAGE_GEN_COMMIT=d2d5705bcb37284c4b08c0ce43c039b1f1004e25

RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# A fetch by commit, then a check that the commit is the one asked for.
RUN git init -q /opt/rpi-image-gen \
 && git -C /opt/rpi-image-gen fetch -q --depth 1 \
      https://github.com/raspberrypi/rpi-image-gen.git "$RPI_IMAGE_GEN_COMMIT" \
 && git -C /opt/rpi-image-gen checkout -q FETCH_HEAD \
 && test "$(git -C /opt/rpi-image-gen rev-parse HEAD)" = "$RPI_IMAGE_GEN_COMMIT"

# The tool's own list of host packages (its `depends` file), from the Debian archive, and the
# Python modules its bdebstrap build would otherwise take from PyPI: ruamel.yaml at run time,
# setuptools and wheel to build it.
RUN apt-get update \
 && /opt/rpi-image-gen/install_deps.sh \
 && apt-get install -y --no-install-recommends python3-ruamel.yaml python3-setuptools python3-wheel \
 && rm -rf /var/lib/apt/lists/*

# pip never reaches an index: it builds bdebstrap from its checked source archive with the
# Debian modules above (no build isolation, which would fetch setuptools) and installs no
# dependency of its own. `no-build-isolation = false` is pip's spelling for "off".
RUN printf '[global]\nno-index = true\nno-build-isolation = false\nno-deps = true\n' > /etc/pip.conf

WORKDIR /opt/rpi-image-gen
