# syntax=docker/dockerfile:1

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY tsconfig.json ./
COPY src ./src

USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD wget -qO- "http://127.0.0.1:${WEBHOOK_PORT:-4000}/health" || exit 1

# `node --import tsx` keeps node as PID 1 so SIGTERM reaches the shutdown handler.
CMD ["node", "--import", "tsx", "src/index.ts"]
