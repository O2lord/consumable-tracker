FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# postinstall needs scripts/ before npm ci runs
COPY scripts ./scripts
# ECONNRESET fix: retry flaky registry fetches, and keep the npm cache between
# builds so a re-run resumes instead of re-downloading everything.
RUN --mount=type=cache,target=/root/.npm \
    npm config set fetch-retries 6 \
    && npm config set fetch-retry-mintimeout 20000 \
    && npm config set fetch-retry-maxtimeout 120000 \
    && npm config set fetch-timeout 300000 \
    && npm config set maxsockets 4 \
    && npm ci --no-audit --no-fund

FROM node:22-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public
# Migrations and the one-off scripts run inside this image (see dokploy-migration.md, Phase 5).
# The app bundles `postgres` into its own build, so the standalone scripts need their own copy (it has no dependencies).
COPY --from=deps --chown=node:node /app/node_modules/postgres ./node_modules/postgres
COPY --from=builder --chown=node:node /app/db ./db
COPY --from=builder --chown=node:node /app/scripts ./scripts
# bootstrap-admin.ts imports these two files; both depend on Node built-ins only.
COPY --from=builder --chown=node:node /app/server/auth/password.ts ./server/auth/password.ts
COPY --from=builder --chown=node:node /app/lib/staff-id.ts ./lib/staff-id.ts
USER node
EXPOSE 3000
# Apply any new migrations first (a lock stops two instances doing it at once), then start the app.
# If a migration fails the container stops, so a broken schema never serves traffic.
CMD ["sh", "-c", "node scripts/migrate.mjs && node server.js"]
