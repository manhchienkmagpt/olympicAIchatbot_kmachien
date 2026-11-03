FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runner
ARG TARGETARCH
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV HOME=/home/nextjs
ENV TZ=UTC

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl bash libsecret-1-0 libnss3 ripgrep \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs --create-home --home-dir /home/nextjs nextjs \
  && install -d -m 0700 -o nextjs -g nodejs /home/nextjs/.gemini

COPY docker/install-agy.sh /tmp/install-agy.sh
RUN sh /tmp/install-agy.sh "$TARGETARCH" && rm /tmp/install-agy.sh

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --chown=nextjs:nodejs scripts/check-agy.mjs /app/scripts/check-agy.mjs

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]

