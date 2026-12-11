FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim AS runtime-base
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates libstdc++6 && rm -rf /var/lib/apt/lists/*

FROM runtime-base AS media-tools
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
COPY scripts/setup-youtube.sh /tmp/setup-youtube.sh
# Reuse the Linux installer’s pinned yt-dlp release and per-architecture SHA-256.
RUN VM_STATE_DIR=/tmp/media-tools bash /tmp/setup-youtube.sh

FROM runtime-base
WORKDIR /app
ENV NODE_ENV=production HOME=/home/node VM_STATE_DIR=/state TMPDIR=/tmp/venommusic-media VM_CONTAINER_HEALTH=1
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=media-tools /tmp/media-tools/youtube/bin/yt-dlp /home/node/.local/share/venommusic-next/youtube/bin/yt-dlp
COPY --chown=node:node package.json ./
RUN mkdir -m 700 /state /tmp/venommusic-media /run/venommusic-next && \
    chown node:node /state /tmp/venommusic-media /run/venommusic-next
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD ["node", "dist/tools/healthcheck.js"]
CMD ["node", "dist/bot/index.js"]
