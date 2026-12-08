FROM node:24.23.0-alpine AS base
WORKDIR /app
# Alpine ships libssl.so.3 but no `openssl` CLI on PATH — without it,
# Prisma's own OpenSSL-version probe (both at `prisma generate` time and
# again at query-engine load time) fails, silently falls back to the
# openssl-1.1.x musl engine, and every query crashes with "Error loading
# shared library libssl.so.1.1: No such file or directory" even though
# binaryTargets in schema.prisma lists the correct openssl-3.0.x engine.
RUN apk add --no-cache openssl

FROM base AS deps
COPY package.json package-lock.json* ./
COPY prisma ./prisma
RUN npm ci

FROM deps AS build
COPY . .
RUN npm run prisma:generate && npm run build

FROM base AS runtime
ENV NODE_ENV=production
COPY package.json package-lock.json* ./
COPY prisma ./prisma
# --ignore-scripts: the "prepare" lifecycle script installs husky's git
# hooks, but husky itself is a devDependency --omit=dev just excluded —
# without this flag `npm ci` fails trying to run a binary it didn't
# install. Nothing else in this stage needs an install script; prisma's
# codegen is invoked explicitly on the next line instead of relying on it.
RUN npm ci --omit=dev --ignore-scripts && npx prisma generate
COPY --from=build /app/dist ./dist
RUN chown -R node:node /app

# The base image ships a non-root `node` user (uid 1000) — this process
# holds a decrypted Ed25519 signing key in memory (see
# src/lib/signing-key-provider.ts), so it has no business running as root.
USER node

EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://localhost:4000/api/health', (r) => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"
CMD ["node", "dist/server.js"]
