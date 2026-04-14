# =============================================================================
# Release Pilot — Multi-stage Docker build
# =============================================================================
# Stage 1: Install dependencies (cached layer)
# Stage 2: Lean production image
# =============================================================================

FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

FROM node:20-alpine AS runtime
WORKDIR /app

# Non-root user for security
RUN addgroup -g 1001 pilot && adduser -u 1001 -G pilot -s /bin/sh -D pilot

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src/ ./src/

# Private key gets mounted at runtime, not baked into the image
# Example: -v /path/to/private-key.pem:/app/private-key.pem:ro

USER pilot

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:3000/health || exit 1

CMD ["node", "src/index.js"]
