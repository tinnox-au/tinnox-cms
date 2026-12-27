# ffmpeg, to make the sample videos of the tests: generate.mjs here and tests/bench/licence-hold.ts
# build this image and run it. No environment runs it and nothing of it ships: the media worker's
# image has only the small ffprobe that apps/media-worker/Dockerfile builds. It reads nothing but
# what those two files give it, so its ffmpeg is whichever build Alpine has.
FROM node:24.24.0-alpine3.24@sha256:0a86784c21bbebb1d901d01fcfb06659da580c0d7e81a712d93e4fa2fb3a89f0
RUN apk add --no-cache ffmpeg
USER node
ENTRYPOINT ["ffmpeg"]
