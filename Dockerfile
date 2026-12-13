# syntax=docker/dockerfile:1

# plunk-mcp over Streamable HTTP. The same package also runs over stdio with
# npx; this image is for serving it at a URL.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
# --ignore-scripts: `prepare` would run tsc before the sources are copied in.
RUN npm ci --ignore-scripts
COPY src ./src
RUN npx tsc

FROM node:22-alpine
LABEL org.opencontainers.image.source="https://github.com/ignytehq/plunk-mcp" \
      org.opencontainers.image.description="MCP server for Plunk, over Streamable HTTP" \
      org.opencontainers.image.licenses="MIT"

ENV NODE_ENV=production \
    PLUNK_MCP_TRANSPORT=http \
    PLUNK_MCP_HOST=0.0.0.0 \
    PLUNK_MCP_PORT=3000

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/dist ./dist

# The image's own unprivileged user. Nothing is written to disk.
USER node
EXPOSE 3000

# /healthz answers before any Host or token check, so this works whatever
# PLUNK_MCP_ALLOWED_HOSTS and sign-in are set to.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PLUNK_MCP_PORT || 3000) + '/healthz').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

ENTRYPOINT ["node", "dist/index.js"]
