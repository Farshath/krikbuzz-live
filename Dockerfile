# syntax=docker/dockerfile:1

# --- Stage 1: Build client and server + generate Prisma client ---
FROM node:24-bookworm-slim AS builder

WORKDIR /app

# Native build toolchain only in builder stage (supports argon2 if prebuild unavailable)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ openssl \
    && rm -rf /var/lib/apt/lists/*

# Copy workspace manifests first for optimal layer caching
COPY package.json package-lock.json ./
COPY client/package.json ./client/
COPY server/package.json ./server/

RUN npm ci

# Copy application source (no .env files due to .dockerignore)
COPY client ./client
COPY server ./server
COPY tsconfig*.json ./

# Generate Prisma Client (schema requires no live DB connection)
RUN npm run db:generate --workspace=server

# Build React frontend (client/dist) and Express backend (server/dist)
RUN npm run build

# Prune devDependencies for lean runtime image
RUN npm prune --omit=dev

# --- Stage 2: Minimal non-root production runtime ---
FROM node:24-bookworm-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=5000

RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl \
    && rm -rf /var/lib/apt/lists/*

# Copy only required production artifacts and dependencies
COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/client/dist ./client/dist
COPY --from=builder /app/server/package.json ./server/package.json
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/server/prisma ./server/prisma
COPY --from=builder /app/server/prisma.config.ts ./server/prisma.config.ts
COPY --from=builder /app/server/src/generated ./server/src/generated

# Run strictly as non-root built-in node user
RUN chown -R node:node /app
USER node

EXPOSE 5000

CMD ["node", "server/dist/server.js"]
