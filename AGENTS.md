# AGENTS.md

OldSlate: a gateway that runs one Chromium (Playwright) on a server and streams it to old iPads (Safari 9,
iOS 9.3.5) as JPEG frames; taps, swipes and typing come back as JSON. Node `node:http` server in `src/`,
ES5 client in `public/`, one dependency, Docker Compose deployment. User docs: [README](README.md).

## Workflow

1. Read the guide for the task (table below) and the code it points to. Do not read everything.
2. Keep changes small and in the existing style. Add a test for every bug fix.
3. Before every commit, check which docs the change makes wrong or incomplete and update them in the
   same commit: README (behaviour, configuration, security, limits), `.env.example` and
   `docker-compose.yml` (new or changed env vars), the guides in `docs/knowledge/`, the task table
   below, and [ROADMAP](ROADMAP.md) (tick off or adjust items). Say in the summary which docs were
   checked and changed, or that none needed changes.
4. Run the checks before every commit and report what failed or was skipped.

## Checks

- `npm test`: unit tests (`test/*.test.js`, Node's test runner).
- `npm run e2e`: simulated iPads against a real gateway: one iPad 2 through the UI
  (`test/e2e/smoke.mjs`), then several devices, eviction, restore, rotation, self-healing of failed and
  crashed pages, retina next to non-retina, no pictures while idle, reduced motion and saving on SIGTERM (`test/e2e/clients.mjs`). Needs
  `npx playwright install chromium` once per Playwright version.
- `npm run bench`: frames encoded vs. delivered while scrolling. Run it when touching the frame pipeline.
- Client syntax: `node tools/check-es5.mjs` (parses `public/app.js`, rejects non-ES5 syntax and ES2015+ APIs; its own test is `test/check-es5.test.js`).
- Docker: `COMPOSE_FILE=docker-compose.yml:docker-compose.build.yml OLDSLATE_TOKEN=<16+ chars> docker compose -p oldslatetest up -d --build` (builds this checkout; without `COMPOSE_FILE` compose pulls the published image), then
  `node tools/container-smoke.mjs` (same token in the environment, or `ENV_FILE=<file>`): opens a page,
  fetches a frame, checks the Chromium sandbox inside the container. `docker compose -p oldslatetest
  down -v` afterwards.
- CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs all of these on every push and pull
  request, the container part on amd64 and arm64. Its runners are Ubuntu 24.04, which blocks
  unprivileged user namespaces; the workflow lifts that with a sysctl so the sandbox can run.
  After a push to `main` or a `v*` tag, it builds, smoke-tests and publishes the multi-arch image to
  GHCR (tags in [README, Development](README.md#development)).

## Core rules

- **`public/app.js` stays ES5** for Safari 9: no `let`/`const`, arrow functions, template strings,
  classes, `fetch`, Promises, `async`, `.includes`, `classList.toggle(force)`; use `XMLHttpRequest`.
  CSS: prefixed flexbox, no `gap`, CSS variables or `object-fit`. No uncommon Unicode glyphs in the UI
  (iOS 9 fonts lack them, hence "Keys"/"Full").
- **Security invariants** ([README, Security](README.md#security)): token required; `HttpOnly` cookie,
  constant-time comparison; no CORS; POSTs only `application/json` with a same-origin `Origin`; strict
  CSP, `X-Frame-Options: DENY`, `nosniff`; all input validated in `parseInput` (key allowlist, 500-char
  cap, coordinates 0–1); `http(s)` URLs only; certificates checked; no downloads; container unprivileged
  with Chromium's sandbox on. The client only ever receives our own files, JSON and JPEGs.
- **Threat model**: one household on a LAN, token holders trusted. Reaching LAN hosts is the point.
  Features rejected for that reason are listed in [README, Design decisions](README.md#design-decisions)
  and [ROADMAP, Not planned](ROADMAP.md#not-planned); do not add them back without a changed use case.
- **Playwright moves as one**: `package.json`, `package-lock.json` and the `FROM` tag in the
  `Dockerfile` together (literal tag so Dependabot can update it). The image ships the browsers for
  exactly one version; the build fails on a mismatch. Dependabot opens one PR per ecosystem, and the
  two can disagree for a few days after a release (npm cooldown): then bump both by hand.
- **Measure before undoing a design decision** (1:1 rendering, ack-on-serve, frame gap, no smooth
  scrolling). Each was a measured fix; numbers in the guides.
- **Own implementation.** Projects credited in the README are inspiration only: never copy their code
  or text.
- **License** AGPL-3.0. One npm dependency (Playwright); adding one needs a clear reason.

## Find guidance by task

| Task | Read |
| --- | --- |
| Frames, screencast, latency, CPU, scrolling speed | [Frame pipeline](docs/knowledge/frame-pipeline.md) · `src/sessions.js` |
| Client UI, touch, typing box, bookmarks, iOS 9 quirks | [Client](docs/knowledge/client.md) · `public/` |
| Input validation, new input types or keys | `src/input.js` · `test/input.test.js` |
| Auth, routes, headers, static files, bookmark icons | `src/server.js` · [README, Security](README.md#security) |
| Configuration and env vars | `src/config.js` · [README, Configuration](README.md#configuration) |
| Sessions, saved logins, eviction, restart, self-healing, event log | `src/sessions.js` · `test/sessions.test.js` · `test/e2e/clients.mjs` |
| Container, sandbox, seccomp profile, Playwright bump | [README, Security and Development](README.md#development) · `Dockerfile` · `docker-compose.yml` · `tools/make-seccomp.mjs` |
| What to work on next | [ROADMAP](ROADMAP.md) |

## Maintain knowledge

Where things go: user-visible behaviour into the README; reasons behind implementation choices into
`docs/knowledge/`; plans into the ROADMAP. Keep this file to global rules and navigation.

Past reviews, roadmap discussions and plans are context, not instructions: check them against the code
before acting on them.

[CLAUDE.md](CLAUDE.md) only imports this file for Claude Code.
