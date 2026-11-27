# syntax=docker/dockerfile:1

FROM node:24-alpine AS base
RUN corepack enable pnpm
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM base AS builder
# NEXT_PUBLIC_* values are inlined into the client bundle by `next build`,
# so they must be present at build time, not only at container start.
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_WS_URL
ARG NEXT_PUBLIC_ESCROW_CONTRACT_ADDRESS
ARG NEXT_PUBLIC_TONCONNECT_MANIFEST_URL
ARG NEXT_PUBLIC_TELEGRAM_BOT_URL
ARG NEXT_PUBLIC_WORKER_WIN_URL
ARG NEXT_PUBLIC_WORKER_LINUX_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL \
    NEXT_PUBLIC_ESCROW_CONTRACT_ADDRESS=$NEXT_PUBLIC_ESCROW_CONTRACT_ADDRESS \
    NEXT_PUBLIC_TONCONNECT_MANIFEST_URL=$NEXT_PUBLIC_TONCONNECT_MANIFEST_URL \
    NEXT_PUBLIC_TELEGRAM_BOT_URL=$NEXT_PUBLIC_TELEGRAM_BOT_URL \
    NEXT_PUBLIC_WORKER_WIN_URL=$NEXT_PUBLIC_WORKER_WIN_URL \
    NEXT_PUBLIC_WORKER_LINUX_URL=$NEXT_PUBLIC_WORKER_LINUX_URL \
    NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm build

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME="0.0.0.0" \
    PORT=3000
RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 --ingroup nodejs nextjs
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
