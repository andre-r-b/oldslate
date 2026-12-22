# OldSlate roadmap

What comes next, in order. A living document: tick items off, move them, or drop them when they turn
out not to matter. The scope and threat model in the README ([Design decisions](README.md#design-decisions))
still apply: one household, LAN only, as few moving parts as possible.

Last reviewed: 2026-12-22.

## Where we are

Feature-complete for daily use on an iPad 2 (sharp 1:1 rendering, touch, live typing, saved logins,
bookmarks and tiles). Hardened container with Chromium's sandbox, Dependabot keeps Playwright current.
What is missing is mostly around it: no CI, no ready-made image, no release, and the setup has only
been run on one arm64 host.

## Next: v0.1.0-beta.1, ready-made images

Goal: someone else can install OldSlate without building it, and every change, including Dependabot's,
is tested automatically.

- [ ] **CI on every push and pull request** (GitHub Actions): `npm test`, `npm run e2e`.
- [ ] **Docker build plus a start test in CI**, on amd64 and arm64 (GitHub's native arm64 runners, no
      QEMU): start the container with `seccomp-chromium.json`, render a page, and assert the sandbox is
      active. Turn the ad-hoc check used so far into `tools/check-sandbox.mjs`. This also closes
      "sandbox verified on amd64", which has not been done yet.
- [ ] **Dependabot PRs get a test result.** Then a Playwright bump can be merged when it is green,
      instead of testing locally. Check whether Dependabot can now group the npm and Docker updates
      into one PR (multi-ecosystem groups); if not, CI at least fails the mismatched pair.
- [ ] **Pin actions to commit SHAs**, and add `github-actions` to `dependabot.yml` so they stay current.
- [ ] **Publish multi-arch images to GHCR** (`ghcr.io/andre-r-b/oldslate`): `edge` from `main`,
      version tags from git tags, `latest` only for non-beta releases.
- [ ] **Install without cloning**: a compose example that uses the image. It still needs
      `seccomp-chromium.json` next to it (compose reads it from the host), so document fetching both
      files, or keep "clone the repo" as the install path and just skip the build.
- [ ] **SECURITY.md** plus GitHub's private vulnerability reporting (currently off). Short: what is in
      scope given the threat model, how to report.
- [ ] **First release** `v0.1.0-beta.1` with notes, and a short "Upgrading" section in the README
      (`docker compose pull && docker compose up -d`, the volume keeps logins).

## Then: v0.2.0, proven stable

Goal: numbers instead of impressions, and confidence from more than one setup.

- [ ] **Long-running test**: 72 h on the reference iPad, including sleep/wake, Wi-Fi drop and gateway
      restart. Fix whatever reconnect issues show up.
- [ ] **Measure and document a baseline** in the README: RAM per session, CPU idle / dashboard /
      scrolling, touch-to-frame latency, frame size by `JPEG_QUALITY`. Turns "roughly 150–250 MB" into
      hardware advice.
- [ ] **Idle frame-rate cap** (e.g. 1 fps after a few seconds without touch), if the baseline shows
      a live dashboard costs noticeable CPU. Scrolling stays as fast as now.
- [ ] **Several clients at once**: two devices, eviction when `MAX_SESSIONS` is full, restore after
      the session was closed.
- [ ] **Backup and restore** in the README: it is one volume (`/data`), and the files hold session
      cookies.
- [ ] **Test on a second host**, ideally amd64 (Unraid, Proxmox VM or NAS), from the GHCR image.

## Later: v0.3.0, comfort

- [ ] **Kiosk mode** (`KIOSK=1`): no toolbar, the first bookmark as start page; the long-press menu
      stays as a way back (reload, restart). A convenience for wall-mounted tablets, not an access
      control: whoever can touch the iPad can still use the page.
- [ ] **Unraid Community Apps template**, once images exist.
- [ ] **Screenshots** in the README (toolbar, typing box, tiles).
- [ ] **Compatibility notes**: which devices and apps were actually tried, and what did not work.
      Only entries that were tested; no list of candidates.
- [ ] **Known limitation: short animations can end on an intermediate frame** for a slow client
      (documented in the code history). Revisit only if it bothers in practice: one screenshot after a
      burst would fix it.

## v1.0.0

Released images used by people other than the author for a while, upgrades that worked across
several Playwright releases, and the README covering install, upgrade, backup and limits. No feature
list on purpose: 1.0 means "proven", not "more".

## Not planned

Decided against, so they do not come back as open tasks. Reasons in the README's design decisions;
revisit only if the threat model or the use changes.

- Per-device tokens or pairing, host allowlist, rate limiting, shorter cookie lifetime, built-in
  HTTPS (use a reverse proxy). Single household on a LAN, token holders are trusted.
- "Forget device" button: log out in the app or delete the device's file in `/data`.
- Skipping unchanged frames on the 8 s poll timeout: negligible on a LAN, awkward with an `<img>`.
- Video, sound, DRM services, pinch zoom, multitouch gestures, uploads/downloads, clipboard.
- **PNG mode** and **adaptive JPEG quality**: PNG frames of real pages are larger than JPEG, and a
  fixed `JPEG_QUALITY` already does the job.
- **Home Assistant add-on**: a full Chromium inside HA OS is heavy, and the add-on format brings its own
  maintenance. Docker on any host covers it.
- **Container vulnerability scanning (Trivy) and SBOM** as release blockers: the base image is
  Microsoft's Playwright image, which we update but do not control, so findings would be mostly noise
  we cannot act on. Fine to add later as information only.
- Accounts, an admin UI, a database, frontend frameworks, telemetry, extra npm dependencies without a
  clear need.

## Outside this repo

- **3D-printable wall mount** for the iPad 2: its own project; link it from the README once it exists.
- **Community posts** (Home Assistant forum, r/selfhosted): after the first release with images, so
  people can try it in one command.
