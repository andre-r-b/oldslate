# The base image ships the browsers for one exact Playwright release, so this
# tag MUST match the playwright version in package.json / package-lock.json.
# The check after npm ci fails the build if they disagree.
FROM mcr.microsoft.com/playwright:v1.66.1-noble

# Links the published image (ghcr.io) to this repository.
LABEL org.opencontainers.image.source="https://github.com/andre-r-b/oldslate" \
      org.opencontainers.image.description="Remote-browser gateway that keeps old iPads (iOS 9) useful for modern web apps" \
      org.opencontainers.image.licenses="AGPL-3.0-only"

WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
 && node -e "const fs = require('fs'); const { chromium } = require('playwright'); \
      const exe = chromium.executablePath(); \
      if (!fs.existsSync(exe)) { console.error('Base image has no browser for this Playwright version: ' + exe); process.exit(1); }"

COPY src ./src
COPY public ./public

# Saved logins live here (one file per device). Owned by the runtime user so a
# fresh named volume inherits the right ownership.
RUN mkdir -p /data && chown pwuser:pwuser /data && chmod 700 /data

# Chromium's sandbox runs as an unprivileged user (it creates user namespaces,
# see seccomp-chromium.json). pwuser ships with the Playwright image.
USER pwuser

ENV PORT=8787 \
    DATA_DIR=/data
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
