# OldSlate roadmap

What comes next, in order. A living document: tick items off, move them, or drop them when they turn
out not to matter. The scope and threat model in the README ([Design decisions](README.md#design-decisions))
still apply: one household, LAN only, as few moving parts as possible.

Last reviewed: 2026-12-22.

## Where we are

Feature-complete for daily use on an iPad 2 (sharp 1:1 rendering, touch, live typing, saved logins,
bookmarks and tiles). Hardened container with Chromium's sandbox, Dependabot keeps Playwright current.
First beta `v0.1.0-beta.1` is out as a ready-made image (`latest`). CI tests every change, including
the container and its sandbox on amd64 and arm64, before an image is published.

## Next: v0.1.0-beta.1, ready-made images

Goal: someone else can install OldSlate without building it, and every change, including Dependabot's,
is tested automatically.

- [x] **CI on every push and pull request** (GitHub Actions): `npm test`, `npm run e2e`, ES5 check.
- [x] **Docker build plus a start test in CI**, on amd64 and arm64 (native runners): builds with
      `seccomp-chromium.json`, renders a page and asserts the sandbox is active
      (`tools/container-smoke.mjs`, `tools/check-sandbox.mjs`). Sandbox verified on amd64 this way.
- [ ] **Dependabot PRs get a test result** (done: CI runs on them). Still open: check whether Dependabot
      can group the npm and Docker updates into one PR (multi-ecosystem groups); until then each of the
      pair fails the container job alone, see README, Development.
- [x] **Pin actions to commit SHAs**, and `github-actions` in `dependabot.yml` keeps them current.
- [x] **Publish multi-arch images to GHCR** (`ghcr.io/andre-r-b/oldslate`): `edge` from `main`,
      version tags from git tags plus `latest` (betas included), `sha-<commit>` for every build.
      Each architecture is smoke-tested before it is pushed; the package is public.
- [x] **Install without cloning**: `docker-compose.yml` uses the published image (`OLDSLATE_VERSION`
      picks the tag, default `latest`); the README fetches it, `seccomp-chromium.json` and `.env.example`
      with curl. Building from a checkout moved to `docker-compose.build.yml`.
- [x] **SECURITY.md** plus GitHub's private vulnerability reporting: how to report, supported versions,
      scope given the threat model.
- [x] **First release** `v0.1.0-beta.1` (GitHub pre-release with notes); the compose default is now
      `latest`.

## Then: v0.2.0, proven stable

Goal: numbers instead of impressions, and confidence from more than one setup.

- [ ] **Long-running test**: 72 h on the reference iPad, including sleep/wake, Wi-Fi drop and gateway
      restart. Fix whatever reconnect issues show up. The gateway logs one line per session, page and
      browser event for it.
- [x] **Measure and document a baseline** in the README: RAM per session, CPU idle / dashboard /
      scrolling, touch-to-frame latency, frame size by `JPEG_QUALITY`. Measured on the reference CM4
      with `tools/measure.mjs`; details in docs/knowledge/frame-pipeline.md.
- [x] **Several clients at once**: two devices, eviction when `MAX_SESSIONS` is full, restore after
      the session was closed (`test/e2e/clients.mjs`). Found and fixed: logins were not saved on
      SIGTERM, so every restart or update lost up to 5 minutes of them.
- [x] **Backup and restore** in the README: it is one volume (`/data`), and the files hold session
      cookies. Round trip tested.
- [x] **Kiosk robustness** (ideas from the oldslate-kiosk fork): failed and crashed pages heal on
      their own, rotating while the session is gone keeps the address, retina iPads get real 2×
      frames (one Chromium per pixel ratio, `MAX_DPR`), no 30 s wait for the first picture on slow
      hosts, stricter ES5 check.
- [x] **Quiet when idle**: a still page costs the iPad two tiny requests a minute instead of a picture
      every 8 s and a state request every 3 s; changes still show at once (`/api/change`).
- [x] **Reduced motion**: pages are told the user prefers it (`REDUCE_MOTION`), which stopped
      blinking and flowing dashboard cards that cost about 1.5 cores.
- [ ] **Test on a second host**, ideally amd64 (Unraid, Proxmox VM or NAS), from the GHCR image.

## Later: v0.3.0, comfort

- [ ] **Keep the screen on** from the long-press menu, e.g. while cooking. Pages cannot do it (a
      recipe app's wake lock acts on the gateway's Chromium), and Safari 9 has no Wake Lock API; only
      workarounds exist, so check first whether one works on iOS 9.
- [ ] **Freeze pages nobody watches** (CDP lifecycle state) once the iPad is locked, thaw on wake:
      a session lives `SESSION_IDLE_MS` after the last look, and a page with animations that ignore
      reduced motion, or with live data, keeps Chromium busy all that time. Check how apps reconnect.
- [ ] **Clock screen** after some idle minutes, tap to wake. Stops all requests, but the iPad 2's LCD
      stays lit, so iOS Auto-Lock saves more; only worth it for a display that must stay on.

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
- **Idle frame-rate cap**: a live dashboard costs about 15 % CPU on a CM4, which is acceptable, and
  fetching at about 1 frame/s is exactly when the last state of a short change can be missed (see the
  frame pipeline guide).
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
