# syntax=docker/dockerfile:1

# plunk-mcp over Streamable HTTP. The same package also runs over stdio with
# npx; this image is for serving it at a URL.

# The first two stages run on the build machine's own architecture. Their output
# is plain JavaScript, the same for every platform, and npm under emulation can
# crash and hang the build.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
# --ignore-scripts: `prepare` would run tsc before the sources are copied in.
RUN npm ci --ignore-scripts
COPY src ./src
RUN npx tsc

# Production dependencies only, installed here so the final image needs no npm.
# None of them may contain native code: it would be built for the wrong platform.
FROM --platform=$BUILDPLATFORM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM node:22-alpine
LABEL org.opencontainers.image.source="https://github.com/ignytehq/plunk-mcp" \
      org.opencontainers.image.description="MCP server for Plunk, over Streamable HTTP" \
      org.opencontainers.image.licenses="MIT"

ENV NODE_ENV=production \
    PLUNK_MCP_TRANSPORT=http \
    PLUNK_MCP_HOST=0.0.0.0 \
    PLUNK_MCP_PORT=3000

# Alpine's fix for CVE-2026-124747, which the Node base image does not have yet.
RUN apk upgrade --no-cache busybox busybox-binsh ssl_client

# The server only needs `node`. The package managers the base image ships are
# unused here, and their bundled packages are most of what scanners flag.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg

WORKDIR /app
COPY package.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist

# The image's own unprivileged user. Nothing is written to disk.
USER node
EXPOSE 3000

# /healthz answers before any Host or token check, so this works whatever
# PLUNK_MCP_ALLOWED_HOSTS and sign-in are set to.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PLUNK_MCP_PORT || 3000) + '/healthz').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

ENTRYPOINT ["node", "dist/index.js"]
