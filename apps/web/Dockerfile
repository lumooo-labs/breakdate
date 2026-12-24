# Breakdate web app image. Owner: web-scaffold.
# breakdate.dev is built from this file on Railway (first build that worked: 24 Dec 2026).
#
# Build from the repository root (the app needs the workspace packages):
#   docker build -f apps/web/Dockerfile --build-arg NEXT_PUBLIC_SITE_URL=https://breakdate.example -t breakdate-web .
# Or use apps/web/docker-compose.yml, which also starts Postgres.
#
# NEXT_PUBLIC_SITE_URL is a build argument because Next.js writes NEXT_PUBLIC_ values into the
# build. It sets links, the OAuth callback, and whether HTTPS-only headers are sent: give the https
# address you serve the site on. Left empty, the build sends no HSTS, so plain http still works.
#
# LEGAL_ENTITY_NAME and LEGAL_COUNTRY are build arguments too: /terms, /privacy and /faq are static
# pages, so they read them when the image is built, not when the container starts. Pass both:
#   --build-arg LEGAL_ENTITY_NAME="..." --build-arg LEGAL_COUNTRY="..."
# Without both, /terms and /privacy say "Legal details not set yet." and all three show the draft banner.
#
# On start the container applies the migrations in apps/web/drizzle to DATABASE_URL, then starts
# the server. It stops with a message if that folder is missing (generate it first) or if
# DATABASE_URL is not set (a production server refuses the local PGlite fallback).

FROM node:22-bookworm-slim AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/data/package.json packages/data/
COPY packages/core/package.json packages/core/
COPY packages/cli/package.json packages/cli/
COPY packages/action/package.json packages/action/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund

FROM deps AS build
ARG NEXT_PUBLIC_SITE_URL=""
ARG LEGAL_ENTITY_NAME=""
ARG LEGAL_COUNTRY=""
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    LEGAL_ENTITY_NAME=$LEGAL_ENTITY_NAME \
    LEGAL_COUNTRY=$LEGAL_COUNTRY \
    NEXT_TELEMETRY_DISABLED=1
COPY . .
RUN npm run build -w @breakdate/data \
 && npm run build -w @breakdate/core \
 && npm run build -w @breakdate/web

FROM node:22-bookworm-slim AS run
ARG NEXT_PUBLIC_SITE_URL=""
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    PORT=3000
WORKDIR /repo
COPY --from=build --chown=node:node /repo /repo
USER node
WORKDIR /repo/apps/web
EXPOSE 3000
CMD ["sh", "-c", "if [ -z \"$DATABASE_URL\" ]; then echo 'DATABASE_URL is not set. Point it at Postgres (docker-compose.yml does).' >&2; exit 1; fi; if [ ! -d drizzle ]; then echo 'apps/web/drizzle is missing. Generate migrations first: npm run db:generate -w @breakdate/web' >&2; exit 1; fi; node ../../node_modules/drizzle-kit/bin.cjs migrate && exec node ../../node_modules/next/dist/bin/next start -p \"$PORT\""]
