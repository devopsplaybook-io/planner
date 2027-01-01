# Images are pinned by digest (node:26-alpine, resolved 2027-01-01) so the
# build is reproducible. To bump: resolve the new tag digest with
# `docker buildx imagetools inspect node:26-alpine` (or Docker Hub) and update
# both stages below; update the tag in the comment too.
# BUILD
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 as builder

WORKDIR /opt/src

RUN apk add --no-cache bash git python3 perl alpine-sdk cmake

# Embedded speech-to-text engine (whisper.cpp): compiled once at image build
# time, spawned per transcription by planner-server at runtime
# Pinned whisper.cpp release and commit: a moved or retagged release fails the
# build instead of silently changing the engine.
ARG WHISPER_CPP_VERSION=v1.9.6
ARG WHISPER_CPP_COMMIT=96ec4d9823e9d0211944172da35f9f29134af990
RUN git clone --depth 1 --branch ${WHISPER_CPP_VERSION} \
      https://github.com/ggml-org/whisper.cpp /opt/src/whisper.cpp \
 && test "$(git -C /opt/src/whisper.cpp rev-parse HEAD)" = "${WHISPER_CPP_COMMIT}" \
 && cmake -S /opt/src/whisper.cpp -B /opt/src/whisper.cpp/build -DCMAKE_BUILD_TYPE=Release \
      -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF \
      -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF \
 && cmake --build /opt/src/whisper.cpp/build --target whisper-cli -j"$(nproc)"

COPY planner-server planner-server

RUN cd planner-server && \
    npm ci && \
    npm run build && \
    npm prune --omit=dev

COPY planner-web planner-web

RUN cd planner-web && \
    npm ci && \
    npm run generate

# RUN
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

# ffmpeg decodes the dictation uploads to 16 kHz WAV for whisper-cli;
# tzdata resolves the TZ environment variable (IANA name, default UTC) so the
# server timezone drives the day boundaries — without it Alpine silently
# ignores TZ and everything evaluates in UTC
RUN apk add --no-cache gzip ffmpeg tzdata

ENV TZ=UTC

COPY --from=builder --chown=node:node /opt/src/planner-server/node_modules /opt/app/planner/node_modules
COPY --from=builder --chown=node:node /opt/src/planner-server/dist /opt/app/planner/dist
COPY --from=builder --chown=node:node /opt/src/planner-web/.output/public /opt/app/planner/web
COPY --from=builder --chown=node:node /opt/src/whisper.cpp/build/bin/whisper-cli /opt/app/planner/bin/whisper-cli
COPY --chown=node:node planner-server/config.json /opt/app/planner/config.json
COPY --chown=node:node planner-server/sql /opt/app/planner/sql
COPY --chown=node:node package.json /opt/app/planner/package.json

# The persistent data volume must be writable by the unprivileged runtime
# user (UID/GID 1000, the `node` user shipped by the base image)
RUN mkdir -p /data && chown node:node /data

USER node

WORKDIR /opt/app/planner

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/api/status || exit 1

CMD [ "dist/App.js" ]
