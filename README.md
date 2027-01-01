# OldSlate

Keeps old iPads useful. A small gateway runs a modern Chromium on your server and streams it to the
iPad's Safari as images; taps, swipes and typing go back the other way. Home Assistant, Mealie and
other current web apps work on an iPad 2 with iOS 9.3.5, whose own Safari can no longer render them.

Inspired by remote-browser projects such as [LegacyBrowser](https://github.com/SmugZombie/LegacyBrowser)
and [Browservice](https://github.com/ttalvitie/browservice).

[Features](#features) · [Install](#install) · [On the iPad](#on-the-ipad) · [Using it](#using-it) ·
[Configuration](#configuration) · [Security](#security) · [Limits](#limits) ·
[Design decisions](#design-decisions) · [Development](#development) · [License](#license)

## Features

- **Sharp text.** The page is rendered at exactly the size the iPad shows it, and re-rendered on every
  rotation, so one image pixel is one screen pixel. Nothing is scaled; scaling is what makes streamed
  text blurry. Retina iPads get 2× frames.
- **Tap, swipe, type.** Swipes scroll whatever is under your finger, including inner scroll areas
  (Home Assistant dashboards). Tapping a text field opens a typing box, in password mode for password
  fields, including fields inside shadow DOM, which Home Assistant uses for its login. Typing is live,
  so search fields that filter as you type (Mealie, for example) do so here too.
- **Bookmarks** as a list or as large tiles with your own icons.
- **Stays logged in.** Cookies and local storage are saved per device on the server, so a session that
  was closed while the iPad slept comes back logged in.
- **Recovers on its own.** While the iPad shows it, a page that failed to load is loaded again every
  10 seconds (after a power cut the gateway is often up before Home Assistant), and a crashed page is
  replaced, logins kept. A wall-mounted iPad needs no tap to come back.
- **Light on an old iPad and a Raspberry Pi.** Frames are long-polled: a new image is sent only when
  the page changed, and the iPad asks for the next one only after it has drawn the last. Chromium only
  encodes as many frames as the iPad fetches (each frame is acknowledged when it is served, not when
  it is produced), and smooth scrolling is off, so a scroll step needs one frame instead of an
  animation. While you touch the page, frames are fetched back to back. When nobody touches it, the
  iPad only waits for the gateway to report a change (one tiny request every 25 seconds if nothing
  happens) and fetches a picture only then, so a dashboard still updates at once. When the iPad
  sleeps, the gateway stops encoding.
- **Safe by default.** A token is required; see [Security](#security).
- One dependency (Playwright). The client is plain ES5 + `XMLHttpRequest`, because that is what Safari 9 runs.

## Install

Docker Compose, on any 64-bit Linux host (x86-64 or arm64, e.g. Raspberry Pi 4/5, Compute Module 4).
The image is ready-made (`ghcr.io/andre-r-b/oldslate`), so nothing is built on the host.

What it needs, measured on a Raspberry Pi Compute Module 4 (4 cores, 8 GB) at `JPEG_QUALITY=60`
with `tools/measure.mjs`:

| | CPU | Frames | RAM |
| --- | --- | --- | --- |
| No iPad connected | 9 % of one core | – | about 100 MB |
| Page that does not change | 4 % of one core | – | + about 120 MB for the first session |
| Live dashboard, one change per second | 10 % of one core | 1 per second, 33 KB | |
| Scrolling | one core (a quarter of the Pi) | 7–8 per second, 110 KB | |
| Home Assistant or Mealie page | | | about 150 MB per session |

Each further session on the same pages adds about 35 MB. From a tap to the new frame on the gateway
takes about 50 ms (90 % under 90 ms); the iPad adds its own time to decode and draw it. A Pi 4 or
CM4 with 2 GB is enough for one or two iPads.

```bash
mkdir oldslate && cd oldslate
base=https://raw.githubusercontent.com/andre-r-b/oldslate/main
curl -fsSLO "$base/docker-compose.yml" -O "$base/seccomp-chromium.json"
curl -fsSL "$base/.env.example" -o .env
mkdir -p bookmark-icons
sed -i "s/^OLDSLATE_TOKEN=.*/OLDSLATE_TOKEN=$(openssl rand -hex 16)/" .env
# optional: add your BOOKMARKS to .env
docker compose up -d
```

`seccomp-chromium.json` has to sit next to `docker-compose.yml`: it lets Chromium run its sandbox (see
[Security](#security)). A `git clone` of the repository works the same way, with these files already
in place.

Logs: `docker compose logs -f`. One line per event: sessions opened and closed (`idle`, `evicted`,
`shutdown`), pages that failed to load, crashed or healed, Chromium started or stopped. Devices
appear as the first 8 characters of their id and addresses only as host and port, so the log holds
no paths, tokens or cookies.

**Update:** `docker compose pull && docker compose up -d`. Logins and settings survive: they live in
the `oldslate-data` volume and `.env`. Fetch `docker-compose.yml` and `seccomp-chromium.json` again
when the release notes say so.

**Versions:** `OLDSLATE_VERSION` in `.env` picks the image tag: `latest` (default) for the newest release, `edge`
for every change on `main` (each passes the full test suite before it is published), or a release such
as `0.1.0-beta.1` to stay on it.

**Backup:** everything worth keeping is `.env`, `bookmark-icons/` and the `oldslate-data` volume (one
file per device with its logins). The gateway saves all logins when it stops, so stop it first:

```bash
docker compose stop
docker run --rm --volumes-from oldslate -v "$PWD":/backup alpine tar czf /backup/oldslate-data.tgz -C /data .
docker compose start
```

Restore on the same or a new host (with `docker-compose.yml` and `.env` in place):

```bash
docker compose create
docker run --rm --volumes-from oldslate -v "$PWD":/backup alpine tar xzf /backup/oldslate-data.tgz -C /data
docker compose start
```

`oldslate-data.tgz` holds session cookies: store it like a password file. Without it, every device just
has to log in again.

## On the iPad

1. **Settings → General → Auto-Lock**: a few minutes if you wake the iPad to look, **Never** only if it
   is meant to stay on. A locked iPad sends no requests at all; pressing Home brings the page back.
   Pages cannot keep the iPad awake (a recipe app's "keep screen on" acts on the gateway's browser).
2. In Safari open `http://<server-ip>:8787/?token=<OLDSLATE_TOKEN>`.
3. Share → **Add to Home Screen**. Keep the `?token=` in that URL: on iOS 9 a home-screen app has its
   own cookie jar, separate from Safari's, and has to present the token itself on first launch.

Launched from the home screen it runs full screen, without Safari's bars. The network spinner next to
the Wi-Fi symbol keeps turning while the page is shown: there is always one request waiting for the
next change. That is normal and costs next to nothing.

## Using it

| | |
|---|---|
| Tap | Clicks in the page. |
| Swipe | Scrolls the area under your finger. |
| Tap a text field | Opens the typing box at the top. Tap the box and type: every letter goes straight to the page, so search fields filter as you type. **Done** closes the box. |
| **Enter** / **Tab** / **Delete** | Press that key in the page (Return on the iPad keyboard is Enter). Login: tap user field, type, **Tab**, type password, **Enter**. |
| Long press | Menu: **Bookmarks**, **Keyboard**, **Restart browser** (for a page that has locked up; logins are kept). |
| ★ | Your bookmarks. Only shown when `BOOKMARKS` is set. |
| **Full** / ≡ | Hide / show the toolbar. The page is re-rendered to the new height. |

iOS only raises its keyboard for a field the user tapped, which is why the typing box needs its own tap.

## Configuration

Set in `.env` (read by `docker-compose.yml`).

| Variable | Default | |
|---|---|---|
| `OLDSLATE_TOKEN` | — | **Required**, at least 16 characters. |
| `BOOKMARKS` | — | `Name=URL, Name=URL\|icon.png`. Shown in this order; the first is the start page on a new device. The icon after `\|` is optional, see below. |
| `BOOKMARK_VIEW` | `list` | `list`: a list under ★. `tiles`: large square tiles (112 px, a bit more than a thumb) across the top of the screen. |
| `MAX_SESSIONS` | `4` | Open browser sessions (one per device). When full, a session idle for 2+ minutes is closed. |
| `SESSION_IDLE_MS` | `1800000` | Close a session after this long without contact. Logins are kept. |
| `MAX_DPR` | `2` | `2`: retina iPads get sharp 2× frames from a Chromium of their own, started when the first one connects; with only one kind of iPad, only one Chromium runs. `1`: retina iPads get normal-resolution frames (slightly soft, a quarter of the pixels), one Chromium for all. |
| `JPEG_QUALITY` | `80` | 30–100. Higher is sharper and larger. On a text-heavy page 80 → 60 gives roughly 135 → 100 KB per frame; try 60–70 if scrolling feels slow. |
| `REDUCE_MOTION` | `1` | Pages are told you prefer reduced motion, as with the iOS setting. Dashboard cards that honour it stop blinking and flowing animations, which otherwise keep the gateway rendering and the iPad fetching frames all the time (measured: about 1.5 cores for a Home Assistant view with animated network cards). `0` shows animations. |
| `IGNORE_HTTPS_ERRORS` | `0` | `1` accepts invalid certificates. Only for LAN services with self-signed certificates. |
| `CHROMIUM_SANDBOX` | `1` | `0` turns Chromium's sandbox off. Only if it cannot start on your host; see [Security](#security). |
| `BROWSER_LOCALE` | `de-DE` | Language the remote browser asks sites for. |
| `TZ` | `Europe/Berlin` | Time zone of the remote browser. |

**Bookmark icons.** Put PNG or JPEG files (up to 512 KB, square looks best, e.g. 128×128) into the
`bookmark-icons/` folder of the checkout and add the file name after the URL:

```
BOOKMARKS=Home Assistant=http://ha.lan:8123|ha.png, Mealie=http://mealie.lan:9000|mealie.png, Router=http://192.168.1.1
```

Only plain file names are allowed, no paths. A bookmark without an icon shows its initial. Icons are
read once at start, so run `docker compose restart` after changing them. A missing or invalid icon
stops the gateway with an error in the log. Folder contents are git-ignored.

Running without a token needs `OLDSLATE_INSECURE_NO_TOKEN=1` and is only sensible on a network you fully trust.

## Security

The gateway is a full browser inside your network: whoever can use it can reach everything that browser
can. It is built accordingly. To report a vulnerability, see [SECURITY.md](SECURITY.md).

- **Token required.** The server refuses to start without one. First visit with `?token=` sets an
  `HttpOnly` cookie. Comparison is constant-time.
- **Same origin only.** No CORS headers; API calls must be `application/json` (which a foreign page
  cannot send without a preflight) and a foreign `Origin` is refused. Together with the token this also
  defeats DNS rebinding.
- **No foreign content on the gateway's origin.** The iPad only ever receives the gateway's own static
  files, JSON and JPEGs — never remote HTML — so a malicious page cannot script the client. The client
  is served with a strict Content-Security-Policy and `X-Frame-Options: DENY`.
- **Validated input.** Coordinates, scroll distances, text length (500 per request) and keys (a fixed
  list) are checked before anything reaches the browser. Only `http(s)` URLs are opened. Device ids
  are 128-bit random and strictly formatted, since they also name the storage file.
- **Certificates are checked** unless `IGNORE_HTTPS_ERRORS=1`.
- **Saved logins** are stored in a Docker volume, one file per device, mode `600`. They contain session
  cookies: treat the volume like a password store.
- **Container** runs as an unprivileged user with all capabilities dropped and `no-new-privileges`.
- **Chromium's own sandbox is on.** Each page renders in a separate process with its own user
  namespace and a syscall filter, so a browser exploit does not directly reach the gateway, its token
  or the saved logins. Docker's default seccomp profile forbids the namespaces this needs, so
  `docker-compose.yml` uses `seccomp-chromium.json`: Docker's default plus `clone`, `unshare`, `setns`
  and `chroot`. No capabilities are added. Hosts with Ubuntu 23.10 or later block unprivileged user
  namespaces by default; allow them with `sysctl kernel.apparmor_restrict_unprivileged_userns=0`, or
  run without the sandbox with `CHROMIUM_SANDBOX=0` (less isolation). Debian and Raspberry Pi OS need
  neither.
- **Keep it updated.** Chromium comes with Playwright, so an outdated Playwright means an unpatched
  browser. Update regularly: `docker compose pull && docker compose up -d`.
- **Not encrypted in transit.** iPad ↔ gateway is plain HTTP, so on an untrusted network what you type is
  readable. Keep it on your home network, or put it behind an HTTPS reverse proxy (iOS 9 needs TLS 1.2
  and a certificate it trusts). Never forward the port to the internet.

## Limits

- A stream of images, not a local browser: expect a few frames per second.
- **No video and no sound.** See below.
- One tab. Links that open a new window open in the current one.
- No file uploads or downloads, no copy & paste between iPad and page.
- Pinch zoom is off, since zooming would blur the stream again.
- Retina and non-retina iPads at the same time need a second Chromium (see `MAX_DPR`).

### Why no video and no sound

The page runs on the server; the iPad only receives still images of it.

- **Video** would need a real video stream. At a few JPEG frames per second, encoded on a Raspberry
  Pi, a video plays as a slide show, and encoding faster would load the Pi and the iPad's network
  far more than a dashboard does.
- **Sound** is produced on the server, where Chromium runs muted: there is no speaker. Bringing it to
  the iPad would need a virtual sound card per session, an audio encoder (ffmpeg) and a separate
  audio stream to Safari, which adds load and attack surface to the container. It would also lag a few
  seconds behind the picture (press pause, the sound stops later), and a home-screen web app on iOS 9
  may stop playing when the screen locks.
- **Spotify and other DRM services** would not play even then: they need Widevine, which the
  Chromium used here does not include.

For music or audiobooks, play them on a device with a proper speaker and use the iPad as the remote,
for example through a Home Assistant media player card.

## Design decisions

Why OldSlate works the way it does. Worth knowing before changing any of it.

**Picture and speed**

- **Rendered 1:1 at the iPad's viewport.** The client reports its exact size (minus the toolbar) and
  re-reports it on rotation. Scaling a fixed-size stream is what makes remote-browser text blurry.
- **Frames are long-polled and acknowledged when served.** Chromium only encodes as many frames as the
  iPad fetches, instead of encoding frames nobody sees. Smooth scrolling is off, so a scroll step costs
  one frame, and the iPad fetches frames back to back only while you touch the page. Otherwise it
  waits for a change report and fetches nothing while the page stands still.
- **One Chromium per pixel ratio, one browser context per device.** Contexts are cheap and keep
  devices' logins apart; the logins are saved per device so a session closed while the iPad slept
  comes back logged in. Chromium streams frames at its launch-time scale factor, so retina iPads need
  their own Chromium; it starts with the first retina iPad and stops a minute after the last one left.

**Small attack surface**

- **Only images go to the iPad.** No proxy that rewrites pages, no "lite" mode, no native app: the
  iPad receives the gateway's own files, JSON and JPEGs, never remote HTML. That keeps a malicious page
  away from the client and keeps the code small (one dependency, Playwright).
- **Chromium stays patched and sandboxed.** Playwright pins one Chromium build, so Dependabot proposes
  every Playwright release. Chromium's own sandbox runs inside the container (see [Security](#security)),
  so a browser exploit does not directly reach the gateway, its token or the saved logins.

**Built for one household on a LAN**

OldSlate assumes everyone who has the token is trusted and that the port is not reachable from the
internet. Some hardening that would matter on a shared or public service is therefore left out on
purpose:

- **One shared token, no per-device tokens or rate limits.** Device ids are 128-bit random and never
  listed, and anyone with the token is trusted anyway. Changing `OLDSLATE_TOKEN` revokes all devices.
- **No allowlist of reachable hosts.** Reaching services on your network is the point, and such a list
  is hard to make tight (redirects, sub-resources). Keeping the port off the internet protects better.
- **Plain HTTP.** Fine on a WPA2 home network; for anything else put it behind an HTTPS reverse proxy.
- **Not built on purpose:** pinch zoom (it would blur the stream), file uploads and downloads,
  clipboard, video and sound (see [Limits](#limits)).

## Development

```bash
npm install
npx playwright install chromium
OLDSLATE_TOKEN=dev-token-0123456789 npm start   # http://127.0.0.1:8787/?token=dev-token-0123456789
npm test        # unit tests
npm run e2e     # simulated iPads: 1:1 rendering, typing, swiping, headers, several devices, saved logins
npm run bench   # scrolling: frames encoded vs. delivered, frame size (GAP_MS, JPEG_QUALITY env)
node tools/measure.mjs  # load: CPU, RAM per session, fps, tap latency, frame size (see the file for the container command)
npm run icons   # regenerate public/icons
node tools/check-es5.mjs        # the client must stay ES5 for Safari 9
node tools/container-smoke.mjs  # against a running container: page, frame, Chromium sandbox
```

`public/app.js` must stay ES5 (no `let`/`const`, arrow functions, template strings, `fetch`,
Promises).

To run your own changes in Docker, build from the checkout: add
`COMPOSE_FILE=docker-compose.yml:docker-compose.build.yml` to `.env`, then `docker compose up -d
--build`. The image is then called `oldslate:local` and never pulled.

CI (`.github/workflows/ci.yml`) runs the tests, the ES5 check and a container build with the smoke
test on amd64 and arm64 for every push and pull request.

When everything passes, CI publishes multi-arch images (amd64, arm64) to
`ghcr.io/andre-r-b/oldslate`: `edge` for every push to `main`, the version (e.g. `0.1.0-beta.1`) for a
tag `v0.1.0-beta.1` together with `latest` (betas included, as there is no stable line yet), and
`sha-<commit>` for every build. Each architecture is built on its own runner and smoke-tested before it is pushed.

Dependabot (`.github/dependabot.yml`) checks daily and opens pull requests for Playwright. A
Playwright release comes as two of them, the npm package and the Docker base image tag, because the
image ships the browsers for exactly one Playwright version. Each one alone fails CI's container job
on purpose (the build refuses the mismatch). Merge one, comment `@dependabot rebase` on the other, and
merge that once CI is green; deploy only after both are in. Or bump both in one commit by hand.

`seccomp-chromium.json` is generated from Docker's default profile
([moby/profiles](https://github.com/moby/profiles/blob/main/seccomp/default.json), Apache-2.0):
`node tools/make-seccomp.mjs <path to default.json>`.

## License

[AGPL-3.0](LICENSE). Copyright © 2026 Andre Baumgärtel.
