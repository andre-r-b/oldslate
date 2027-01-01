# Frame pipeline

**Scope**: how the page gets from Chromium to the iPad: screencast, long-poll, acknowledgement, pacing,
encoding pauses. Code: `src/sessions.js` (server), the frame loop in `public/app.js` (client),
`tools/bench-scroll.mjs` (benchmark).

**Related**: [Entry point](../../AGENTS.md) · [Client](client.md) · [README, Features](../../README.md#features)

## Rules and decisions

- **Render 1:1 at the client's viewport.** The client sends `innerWidth`/`innerHeight` minus the
  toolbar, again on rotation and when the toolbar is hidden; the session resizes to it, and the `<img>`
  is never scaled. Scaling a fixed-size stream (e.g. 1024×768 shown at 75 % in portrait) is what makes
  remote text blurry. `dpr` 2 for retina iPads; a dpr change needs a new browser context.
- **First picture: a screenshot, not awaited.** The screencast only sends frames on change, so a
  static page gets a `page.screenshot`. Chromium holds that back while a screencast frame waits for
  its ack, and the ack only comes from `frame()`, so awaiting it in `startCast` deadlocked until the
  screenshot timed out (30 s without a picture). Seen on CI's slower runner; idea from the fork.
- **One Chromium per pixel ratio.** `Page.startScreencast` follows Chromium's launch-time scale
  factor, not the context's `deviceScaleFactor`: with `dpr` 2 on a normal browser the first frame (a
  `page.screenshot`) was 2×, every screencast frame after it 1×. Verified with Playwright 1.66 /
  Chromium 161, also with new headless. So each pixel ratio gets a browser launched with
  `--force-device-scale-factor`, started on first use and closed after `BROWSER_UNUSED_MS` (60 s)
  without sessions; `MAX_DPR=1` keeps it to one. Idea from the oldslate-kiosk fork. Tested in
  `test/e2e/clients.mjs` with a page that keeps changing, since the first frame hides the problem.
- **Long-poll.** `GET /api/frame` answers as soon as there is a frame the client has not had, otherwise
  after `FRAME_WAIT_MS` (8 s) with the current one, so the client loop never stalls. One client per
  device, so the session remembers what it served (`seq`/`servedSeq`).
- **Reduced motion by default.** Contexts get `reducedMotion: "reduce"` (`REDUCE_MOTION=0` turns it
  off). Found on a real Home Assistant view: UniFi device cards with blinking port LEDs and a network
  flow card kept Chromium repainting at 60 Hz, so the gateway used about 1.5 cores and the iPad fetched
  frames non-stop although nothing changed in substance. Both cards, like HA itself, honour
  `prefers-reduced-motion`. Cards that ignore it still animate; freezing pages nobody watches is a
  ROADMAP idea. e2e step "pages are told to reduce motion". Idea from the oldslate-kiosk fork.
- **Idle clients wait for a change, not for frames.** Within `BUSY_MS` (1.5 s) of an input the client
  fetches frames back to back. Otherwise it asks `GET /api/change?key=`, which answers when there is
  an unserved frame or the address/title/error no longer match `key` (a short hash of them, rechecked
  every second), else after `CHANGE_WAIT_MS` (25 s) with `changed: false`; only `changed: true` leads
  to a frame. Before, a still page cost a re-sent JPEG every 8 s plus `/api/state` every 3 s, which kept
  the iPad's Wi-Fi awake; now about two tiny requests a minute (`requestsPerMin` in
  `tools/measure.mjs`, e2e step "an idle page costs no pictures"). A page that keeps changing costs one
  change request per frame on top. The wait also carries the state for the bar and notices a dropped
  session (404), which the 3 s poll did before. A pending wait counts as a watcher, so the sweep does
  not stop the screencast under it. Idea from the oldslate-kiosk fork.
- **Acknowledge screencast frames when served, not when received.** Chromium only renders the next
  frame after an ack, so it encodes only what the iPad fetches. Measured: 16 fps encoded vs. 5.8
  delivered before, equal after; about 60 % less JPEG work on a Raspberry Pi.
- **`--disable-smooth-scrolling`**: one wheel step is one frame, not an animation the iPad never sees.
- **Client pacing**: no pause between frames while the user touched the page in the last 1.5 s, 120 ms
  when idle on old iOS (30 ms otherwise). Doubled delivered fps while scrolling (5.8 → 12.5 in the
  benchmark). Double-buffered: the next frame loads hidden, then swaps in.
- **Scrolling** = `mouse.move` to the finger, then `mouse.wheel`, so inner scroll containers scroll. One
  scroll request in flight; movement meanwhile accumulates.
- **Encoding stops** 20 s after the last frame request (iPad asleep or app closed) and restarts on the
  next request. Sessions close after `SESSION_IDLE_MS`.

## Numbers

`tools/measure.mjs` measures them: it runs its own gateway in a throwaway container of the image
against test pages (still, live dashboard, long text, tap target) and optionally real URLs, with a
client that pulls frames like the iPad. CPU and memory come from the container's cgroup (memory
without page cache) and the summed PSS of its processes. Run it on the target host; the command is at
the top of the file.

Reference run, Raspberry Pi CM4 (4 cores, 8 GB), v0.1.0-beta.3, iPad 2 viewport 768×960, no iPad
traffic at the same time. Values at `JPEG_QUALITY` 60, with 80 in brackets where it differs:

| Phase | CPU (one core) | fps | Frame | PSS |
| --- | --- | --- | --- | --- |
| Idle, no session | 9 % | – | – | 96 MB |
| Still text page | 4 % | 0.2 | 100 KB (134) | 217 MB |
| Live dashboard (12 cards, 1/s) | 10 % | 1 | 33 KB (45) | 225 MB |
| Scrolling (input every 40 ms) | 105 % | 7.6 | 111 KB (150) | 258 MB |

- Tap to frame on the gateway: median 49 ms, p90 85 ms.
- Sessions: 1 / 2 / 3 on the test pages 229 / 267 / 303 MB PSS, about 36 MB per extra session. Real
  apps (Home Assistant, Mealie, not logged in) about 150 MB per session. The Home Assistant login page
  kept animating (5.5 fps, 147 % CPU), so that row says nothing about a logged-in dashboard.
- Frame KB by quality on the dashboard page: 50: 25, 60: 28, 70: 31, 80: 38, 90: 50.
- Scrolling is bound by encoding, not by the network: quality 60 instead of 80 makes frames 25 % smaller
  but leaves CPU and fps unchanged.

## Known limitation (accepted)

A client fetching slowly (about 1 frame/s) can miss the **final state of a short burst** of changes
(e.g. a 200 ms animation, then still): Chromium drops damage while frames are unacked and does not
re-render after the ack, so the iPad keeps an intermediate frame until the page changes again. A single
change always arrives; acking every outstanding frame does not help. Possible fix if it ever matters:
after a saturated period, take one `page.screenshot` when no frame follows the ack within ~300 ms.
Left as is on purpose; do not add a failing test for it.

## Rejected: idle frame-rate cap

Capping to about 1 fps a few seconds after the last touch would cut the steady load of a live dashboard
(about 15 % on a CM4, acceptable). But a client fetching at that rate is exactly the case of the known
limitation above: the final state of a short burst can be missed, so a dashboard could show stale
values. Not worth it ([ROADMAP, Not planned](../../ROADMAP.md#not-planned)).
