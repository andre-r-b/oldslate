# The base image ships the browsers for one exact Playwright release, so this
# tag MUST match the playwright version in package.json / package-lock.json.
# A mismatch fails at runtime ("Executable doesn't exist"), not at build time.
ARG PLAYWRIGHT_VERSION=1.63.0
FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-noble

WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY public ./public

# Saved logins live here (one file per device). Owned by the runtime user so a
# fresh named volume inherits the right ownership.
RUN mkdir -p /data && chown pwuser:pwuser /data && chmod 700 /data

# Chromium runs without its own sandbox inside a container, so the process
# must not also be root. pwuser ships with the Playwright image.
USER pwuser

ENV PORT=8787 \
    DATA_DIR=/data
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
