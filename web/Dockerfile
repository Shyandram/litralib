FROM debian:trixie-slim AS sandbox-build
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev linux-libc-dev && rm -rf /var/lib/apt/lists/*
COPY web/src/pi-sandbox.c /tmp/pi-sandbox.c
RUN cc -static -O2 -Wall -Wextra -Werror /tmp/pi-sandbox.c -o /tmp/pi-sandbox

FROM node:22.23.2-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils imagemagick util-linux fonts-dejavu-core ca-certificates && rm -rf /var/lib/apt/lists/*
COPY web/package.json web/package-lock.json ./web/
RUN npm --prefix web ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY web/src ./web/src
COPY web/public ./web/public
COPY reader/*.mjs ./reader/
COPY reader/public ./reader/public
COPY assets/icon.png ./assets/icon.png
COPY --from=sandbox-build /tmp/pi-sandbox ./web/bin/pi-sandbox
RUN mkdir -p /data /papers && chown -R node:node /data /papers /app
ENV NODE_ENV=production \
    PAPERLIB_HOST=0.0.0.0 \
    PAPERLIB_PORT=3210 \
    PAPERLIB_DATA_DIR=/data \
    PAPERLIB_PAPERS_DIR=/papers
USER node
EXPOSE 3210
WORKDIR /app/web
CMD ["node", "src/server.mjs"]
