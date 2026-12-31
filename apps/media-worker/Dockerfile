# syntax=docker/dockerfile:1
# Media validation worker (prototype-m0.md D11). Build context: the repository root.
#   docker compose --env-file .env -f infra/docker-compose.yml --profile worker up -d --build media-worker
#
# The image contains only the worker source, the shared contract schemas, its three
# runtime dependencies, ffprobe, poppler (pdfinfo and pdftoppm, CMS-17) with the
# fonts a PDF may not embed, and tinnox-confine, the helper that confines each job's parsers
# (apps/media-worker/confine/confine.c). It contains no application secret and is run with no
# network, a read-only root filesystem and all capabilities dropped.
# Base: Node.js 24 (LTS) on Alpine 3.24, pinned by tag and digest.
# Deploy builds it with infra/deploy/build-image.sh; CI's shipped-image job builds it with the
# same command and runs it behind the API image (scripts/image-check.sh), and the integration
# job builds it from this file through compose for tests/integration/media-worker.test.ts.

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
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/delivery/package.json packages/delivery/
COPY packages/domain/package.json packages/domain/
COPY packages/player-state/package.json packages/player-state/
COPY packages/storage/package.json packages/storage/
COPY tests/package.json tests/
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
      --workspace @tinnox/media-worker --workspace @tinnox/contracts --include-workspace-root=false \
 && rm -rf /root/.npm

# tinnox-confine, built static so it needs nothing of the runtime image. The compiler, the C
# library and the kernel headers (which name the system calls the filter refuses) are pinned as
# the parsers are: a rebuild must not silently change what the helper denies.
FROM node:24.24.0-alpine3.24@sha256:0a86784c21bbebb1d901d01fcfb06659da580c0d7e81a712d93e4fa2fb3a89f0 AS confine
RUN apk add --no-cache 'gcc=15.2.0-r5' 'musl-dev=1.2.6-r5' 'linux-headers=7.0.0-r1'
COPY apps/media-worker/confine/confine.c /src/confine.c
RUN cc -O2 -static -Wall -Wextra -Werror -o /tinnox-confine /src/confine.c

# poppler's pdfinfo and pdftoppm (CMS-17), built from the release its maintainer signed: Alpine
# stays at 25.12.0, which lacks the fixes of CVE-2026-10118 and of the overflows found since
# (CMS-189). The checksum was compared with the release's signature (key CA262C6C 83DE4D2F
# B28A332A 3A6A4DB8 39EAA6D7) when it was written here. Only the two programs are built, with the
# library inside each, and without what a page image never needs: no network, no signatures (NSS,
# GPG), no TIFF, no Cairo, none of the other pdf* programs. Dependabot does not see this version.
# To update it, change the version and the checksum, and re-run the document tests.
FROM node:24.24.0-alpine3.24@sha256:0a86784c21bbebb1d901d01fcfb06659da580c0d7e81a712d93e4fa2fb3a89f0 AS poppler
ARG POPPLER_VERSION=26.12.0
ARG POPPLER_SHA256=1c15f3b4ce790e30bc3c4d32d98efb068a4d48701820ea377d257ced083be024
RUN apk add --no-cache 'g++=15.2.0-r5' 'musl-dev=1.2.6-r5' fortify-headers cmake samurai pkgconf \
      boost-dev fontconfig-dev freetype-dev lcms2-dev libjpeg-turbo-dev libpng-dev openjpeg-dev \
      openjpeg-tools zlib-dev curl
# ADD does not try again if poppler's or ffmpeg's server drops the connection.
RUN curl -fsSL --proto '=https' --retry 6 --retry-all-errors \
      --retry-max-time 180 --connect-timeout 20 --max-time 120 \
      --create-dirs -o /src/poppler.tar.xz https://poppler.freedesktop.org/poppler-${POPPLER_VERSION}.tar.xz \
 && echo "${POPPLER_SHA256}  /src/poppler.tar.xz" | sha256sum -c -
# Hardened as Alpine's own package is: the compiler's defaults and these flags, checked copies
# (fortify-headers, without which _FORTIFY_SOURCE does nothing on musl), and poppler's assertions,
# which a Release build leaves out.
RUN tar -xJf /src/poppler.tar.xz -C /src --strip-components=1 \
 && cmake -S /src -B /build -G Ninja -DCMAKE_BUILD_TYPE=RelWithDebInfo -DCMAKE_INSTALL_PREFIX=/usr \
      -DCMAKE_CXX_FLAGS='-fstack-clash-protection -D_GLIBCXX_ASSERTIONS=1' \
      -DBUILD_SHARED_LIBS=OFF -DENABLE_UTILS=ON -DENABLE_BOOST=ON -DENABLE_LCMS=ON \
      -DENABLE_LIBJPEG=ON -DENABLE_LIBOPENJPEG=ON -DENABLE_LIBCURL=OFF -DENABLE_NSS3=OFF \
      -DENABLE_GPGME=OFF -DENABLE_LIBTIFF=OFF -DENABLE_BROTLI=OFF -DENABLE_HARFBUZZ=OFF \
      -DENABLE_CPP=OFF -DENABLE_GLIB=OFF -DENABLE_QT5=OFF -DENABLE_QT6=OFF \
      -DBUILD_MANUAL_TESTS=OFF \
 && cmake --build /build --target pdfinfo pdftoppm \
 && strip /build/utils/pdfinfo /build/utils/pdftoppm

# ffprobe, built from the release ffmpeg signed, with only what reading an uploaded MP4 needs
# (CMS-205): the MP4 reader (its reader of IAMF sound comes with it), the H.264 decoder and its
# parser, a compressed index (zlib) and local files. No other decoder, no network, no assembly, no
# threads. ffprobe names a track it has no decoder for and goes on, so no file is refused for want
# of a sound decoder. Screens play no sound; if they ever do, add the AAC decoder back: without it
# a damaged AAC header goes unnoticed. The checksum was compared with the
# release's signature (key FCF986EA 15E6E293 A5644F10 B4322F04 D67658D8) when it was written here.
# Hardened as poppler above, and for the same reasons. Dependabot does not see this version: the
# weekly scan (scripts/image-scan.sh) fails when ffmpeg releases a newer one of the same line. To
# update it, read ffmpeg's Changelog, change the version and the checksum, and re-run the worker's
# integration tests.
FROM node:24.24.0-alpine3.24@sha256:0a86784c21bbebb1d901d01fcfb06659da580c0d7e81a712d93e4fa2fb3a89f0 AS ffprobe
ARG FFMPEG_VERSION=8.1.4
ARG FFMPEG_SHA256=8155bdaf6640bfcec206d543a152832d1737a225eb64edf7d9e4f912f0f04bac
RUN apk add --no-cache 'gcc=15.2.0-r5' 'musl-dev=1.2.6-r5' fortify-headers make zlib-dev curl
RUN curl -fsSL --proto '=https' --retry 6 --retry-all-errors \
      --retry-max-time 180 --connect-timeout 20 --max-time 120 \
      --create-dirs -o /src/ffmpeg.tar.xz https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz \
 && echo "${FFMPEG_SHA256}  /src/ffmpeg.tar.xz" | sha256sum -c -
RUN tar -xJf /src/ffmpeg.tar.xz -C /src --strip-components=1 \
 && cd /src \
 && ./configure --prefix=/usr --disable-everything --disable-autodetect --disable-iconv \
      --disable-network --disable-pthreads --disable-doc --disable-debug --disable-asm \
      --optflags=-O2 \
      --extra-cflags=-fstack-clash-protection \
      --disable-avdevice --disable-avfilter --disable-swscale --disable-swresample \
      --disable-programs --enable-ffprobe --enable-zlib --enable-protocol=file \
      --enable-demuxer=mov --enable-decoder=h264 --enable-parser=h264 \
 && make -j"$(nproc)" ffprobe

FROM node:24.24.0-alpine3.24@sha256:0a86784c21bbebb1d901d01fcfb06659da580c0d7e81a712d93e4fa2fb3a89f0 AS runtime
# ffprobe and poppler's programs come from the stages above; here are the libraries they load, and
# poppler-data (the character maps of CJK PDFs). A PDF that does not embed a font is drawn
# with a substitute from the two font packages: Liberation (Latin, Greek and Cyrillic, with the
# metrics of Helvetica, Times and Courier) and WenQuanYi Zen Hei (Chinese, Japanese and Korean).
# fc-cache builds the font cache into the image: the root is read-only at run time, and a job's
# parsers can write nowhere. The font folders get a time in whole seconds first: an image layer
# keeps no nanoseconds, and fontconfig discards a cache whose folder time differs by any.
# The base image's own packages (OpenSSL, zlib, BusyBox) are brought up to Alpine's fixes first:
# the pinned digest keeps them as old as the day the image was made. The pins below still hold.
RUN apk upgrade --no-cache \
 && apk add --no-cache \
      fontconfig freetype lcms2 libjpeg-turbo libpng libstdc++ openjpeg zlib \
      'poppler-data=0.4.12-r0' \
      'font-liberation=2.1.5-r2' 'font-wqy-zenhei=0.9.46-r0' \
 && find /usr/share/fonts -type d -exec touch -d '2026-01-01 00:00:00' {} + \
 && fc-cache --system-only --force \
 && addgroup -S -g 10001 worker \
 && adduser -S -D -H -u 10001 -G worker -s /sbin/nologin worker \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* \
           /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --from=confine /tinnox-confine /usr/local/bin/tinnox-confine
COPY --from=ffprobe /src/ffprobe /usr/bin/
COPY --from=poppler /build/utils/pdfinfo /build/utils/pdftoppm /usr/bin/
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages/contracts ./packages/contracts
COPY apps/media-worker/package.json ./apps/media-worker/package.json
COPY apps/media-worker/src ./apps/media-worker/src
# The worker imports @tinnox/contracts as TypeScript source. Node strips types natively
# for files outside node_modules, so the package is linked exactly as npm workspaces link it.
RUN mkdir -p node_modules/@tinnox \
 && rm -rf node_modules/@tinnox/contracts \
 && ln -s ../../packages/contracts node_modules/@tinnox/contracts
ENV NODE_ENV=production \
    MEDIA_JOBS_DIR=/jobs \
    HOME=/tmp \
    NODE_OPTIONS=--max-old-space-size=256
USER 10001:10001
ENTRYPOINT ["node", "--disable-warning=ExperimentalWarning", "apps/media-worker/src/main.ts"]
