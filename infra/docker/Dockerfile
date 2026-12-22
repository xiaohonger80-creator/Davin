# Davin — one image for the web app and its render worker (the worker runs as a child process).
# Build from the repo root:  docker build -f infra/docker/Dockerfile -t kvaos-web .
FROM node:26-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/agent/package.json apps/agent/
COPY apps/worker/package.json apps/worker/
COPY packages/ packages/
RUN npm ci --ignore-scripts

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w @kvaos/web

FROM node:26-bookworm-slim AS run
# FFmpeg for audio/video, Khmer fonts, and the libraries Remotion's headless Chrome needs.
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg fonts-noto-core fonts-khmeros ca-certificates \
      libnss3 libdbus-1-3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libxcomposite1 \
      libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 libcairo2 \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 KVAOS_STORAGE_DIR=/data
COPY --from=build /app /app
RUN useradd --system --uid 10001 kvaos && mkdir -p /data && chown -R kvaos /data
USER kvaos
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npm", "run", "start", "-w", "@kvaos/web"]
