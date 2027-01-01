// End-to-end check with several devices on one gateway: each gets its own
// browser and logins, MAX_SESSIONS holds, an idle device is evicted, and a
// device whose session was closed comes back logged in. Run: npm run e2e
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { loadConfig } from "../../src/config.js";
import { createServer } from "../../src/server.js";
import { SessionManager } from "../../src/sessions.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const TOKEN = "e2e-clients-token-0123456789";
const IPAD_UA = "Mozilla/5.0 (iPad; CPU OS 9_3_5 like Mac OS X) AppleWebKit/601.1.46 (KHTML, like Gecko) Version/9.0 Mobile/13G36 Safari/601.1";

const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

// A site with a login: /login?name=x sets a cookie and redirects to /, whose
// title says who is logged in.
const site = http.createServer((req, res) => {
  const url = new URL(req.url, "http://site");
  if (url.pathname === "/login") {
    res.writeHead(302, { "Set-Cookie": `who=${url.searchParams.get("name")}; Max-Age=86400; Path=/`, Location: "/" });
    res.end();
    return;
  }
  const who = /(?:^|; )who=(\w+)/.exec(req.headers.cookie || "");
  res.setHeader("Content-Type", "text/html");
  if (url.pathname === "/blink") {
    // Blinks forever unless the user prefers reduced motion, like the LED of a dashboard card.
    res.end("<!doctype html><title>blink</title><style>@keyframes b{50%{opacity:0}}#l{width:40px;height:40px;background:red;animation:b 0.5s infinite}@media (prefers-reduced-motion: reduce){#l{animation:none}}</style><div id=l></div>");
    return;
  }
  if (url.pathname === "/later") {
    // Stands still, then changes once after 14 s, as a dashboard does when a door opens.
    res.end("<!doctype html><title>later</title><h1 id=t>before</h1><script>setTimeout(function(){t.textContent='after'},14000)</script>");
    return;
  }
  if (url.pathname === "/tick") {
    // Changes all the time, so frames come from the screencast, not the first screenshot.
    res.end("<!doctype html><title>tick</title><h1 id=n>0</h1><script>setInterval(function(){n.textContent++},100)</script>");
    return;
  }
  res.end(`<!doctype html><title>user:${who ? who[1] : "none"}</title><h1>${who ? who[1] : "none"}</h1>`);
});
const siteUrl = `http://127.0.0.1:${await listen(site)}/`;

const dataDir = await mkdtemp(path.join(os.tmpdir(), "oldslate-e2e-clients-"));
const config = loadConfig({ OLDSLATE_TOKEN: TOKEN, DATA_DIR: dataDir, BOOKMARKS: `Site=${siteUrl}`, MAX_SESSIONS: "2" });
const logLines = [];
const manager = new SessionManager(config, { log: (line) => logLines.push(line) });
const logged = (pattern) => logLines.some((line) => pattern.test(line));
const gateway = createServer(config, manager);
const gw = `http://127.0.0.1:${await listen(gateway)}`;

const browser = await chromium.launch();
const errors = [];

let failed = false;
async function step(name, fn) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failed = true;
    console.log(`FAIL ${name}\n     ${err.message.split("\n")[0]}`);
  }
}
async function waitFor(check, what, timeout = 15000) {
  const end = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

// One simulated iPad: its own browser context, so its own localStorage and
// therefore its own device id.
async function ipad(width, height, deviceScaleFactor = 1) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor, hasTouch: true, userAgent: IPAD_UA });
  const d = { context, width };
  d.open = async () => {
    d.page = await context.newPage();
    d.page.on("pageerror", (e) => errors.push(e.message));
    await d.page.goto(`${gw}/?token=${TOKEN}`);
    d.device = await d.page.evaluate(() => localStorage.getItem("oldslate.device"));
  };
  d.go = async (url) => {
    await d.page.fill("#address", url);
    await d.page.press("#address", "Enter");
  };
  d.session = () => manager.sessions.get(d.device);
  d.title = async () => (d.session() && d.session().page ? d.session().page.title().catch(() => "") : "");
  d.frameWidth = () => d.page.evaluate(() => {
    const img = document.querySelector(".frame.live");
    return img ? img.naturalWidth : 0;
  });
  // The iPad goes to sleep: no more requests, and long enough ago that its
  // session may be evicted (evictOne only takes sessions idle for 2 min).
  d.sleep = async () => {
    await d.page.close();
    d.page = null;
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (d.session()) d.session().lastSeen = Date.now() - 3 * 60 * 1000;
  };
  return d;
}

try {
  const a = await ipad(768, 1004);
  const b = await ipad(1024, 748);
  const c = await ipad(768, 1004);

  await step("two devices get separate sessions, each rendered 1:1 at its own size", async () => {
    await a.open();
    await b.open();
    assert.notEqual(a.device, b.device);
    await waitFor(async () => (await a.frameWidth()) === 768 && (await b.frameWidth()) === 1024, "frames at 768 and 1024");
    assert.equal(manager.sessions.size, 2);
  });

  await step("logins stay per device", async () => {
    await a.go(`${siteUrl}login?name=alice`);
    await waitFor(async () => (await a.title()) === "user:alice", "device A logged in as alice");
    await b.go(`${siteUrl}login?name=bob`);
    await waitFor(async () => (await b.title()) === "user:bob", "device B logged in as bob");
    await a.session().page.reload();
    assert.equal(await a.title(), "user:alice");
  });

  await step("a third device is refused while both sessions are in use", async () => {
    await c.open();
    await c.page.waitForFunction(() => /all sessions are in use/.test(document.getElementById("status").textContent), null, { timeout: 15000 });
    assert.equal(manager.sessions.size, 2);
    assert.equal(manager.sessions.has(c.device), false);
  });

  await step("once a device sleeps, the waiting one evicts it and its logins are saved", async () => {
    await a.sleep();
    // The client retries every 5 s.
    await waitFor(() => manager.sessions.has(c.device), "device C got a session", 20000);
    assert.equal(manager.sessions.has(a.device), false);
    assert.equal(manager.sessions.size, 2);
    const saved = JSON.parse(await readFile(path.join(dataDir, `${a.device}.json`), "utf8"));
    assert.ok(saved.cookies.some((k) => k.name === "who" && k.value === "alice"), "alice's cookie saved");
    await waitFor(async () => (await c.frameWidth()) === 768, "device C shows frames");
  });

  await step("the evicted device wakes up and is logged in again where it was", async () => {
    await b.sleep();
    await a.open();
    await waitFor(async () => (await a.title()) === "user:alice", "device A back as alice", 20000);
    assert.equal(manager.sessions.has(b.device), false);
    await waitFor(async () => (await a.frameWidth()) === 768, "device A shows frames");
  });

  await step("a session closed while the client is open is reopened by the client, logged in", async () => {
    await manager.close(a.device);
    // The next frame request gets a 404, and the client opens the session again.
    await waitFor(async () => (await a.title()) === "user:alice", "device A reopened as alice", 20000);
    await waitFor(async () => (await a.frameWidth()) === 768, "device A shows frames again");
  });

  await step("a device turned while its session is gone gets it back where it was", async () => {
    await a.go(`${siteUrl}where`);
    await waitFor(() => a.page.evaluate(() => /\/where$/.test(localStorage.getItem("oldslate.lastUrl") || "")), "client knows the address");
    // Turned right after the gateway dropped the session: the resize, not the
    // next frame's 404, is what opens it again.
    await manager.close(a.device);
    await a.page.setViewportSize({ width: 1024, height: 748 });
    await waitFor(async () => (await a.frameWidth()) === 1024, "device A shows frames at the new width", 20000);
    assert.match(a.session().url, /\/where$/);
    assert.equal(await a.title(), "user:alice");
  });

  await step("a page that failed to load is loaded again once its site is back", async () => {
    const probe = http.createServer();
    const port = await listen(probe);
    probe.close();
    const back = `http://127.0.0.1:${port}/`;
    await a.go(back);
    await waitFor(() => a.session().page.url().startsWith("chrome-error:"), "error page shown");
    assert.equal(a.session().url, back, "the address it tried is kept");
    const late = http.createServer((req, res) => { res.setHeader("Content-Type", "text/html"); res.end("<title>late app</title>up"); });
    await new Promise((resolve) => late.listen(port, "127.0.0.1", resolve));
    try {
      await waitFor(async () => (await a.title()) === "late app", "page reloaded by the gateway", 25000);
      assert.equal(a.session().error, "");
      assert.ok(logged(/ page load failed device=\w{8} host=127\.0\.0\.1:\d+ error=net::ERR_CONNECTION_REFUSED/), "load failure logged");
      assert.ok(logged(/ page heal device=\w{8} host=\S+ reason=load-failed/), "heal logged");
      await waitFor(() => logged(/ page healed device=\w{8} host=\S+ tries=\d+/), "recovery logged");
    } finally {
      late.close();
    }
  });

  await step("a crashed page is replaced by the gateway, logins kept", async () => {
    await a.go(siteUrl);
    await waitFor(async () => (await a.title()) === "user:alice", "device A on the site");
    const crashed = a.session().page;
    // Playwright's crash event, as a real renderer crash would emit it.
    // Crashing the renderer for real (chrome://crash, CDP Page.crash) works
    // on macOS and in the container but hangs on CI's Ubuntu runner.
    crashed.emit("crash", crashed);
    await waitFor(() => a.session().page && a.session().page !== crashed, "new page", 25000);
    await waitFor(async () => (await a.title()) === "user:alice", "back on the site as alice");
    await waitFor(async () => (await a.frameWidth()) === 1024, "device A shows frames");
    assert.equal(a.session().error, "");
    assert.ok(logged(/ page crash device=/) && logged(/ session restart device=\w{8} reason=crash/), "crash and restart logged");
  });

  await step("a retina iPad gets 2x frames next to a normal one, from its own Chromium", async () => {
    await c.sleep();
    const r = await ipad(768, 1004, 2);
    await r.open();
    await waitFor(() => manager.sessions.has(r.device), "retina device got a session", 20000);
    for (const [d, kind] of [[r, "retina"], [a, "normal"]]) {
      await d.go(`${siteUrl}tick`);
      await waitFor(async () => (await d.title()) === "tick", `${kind}: ticking page`);
      const seq = d.session().seq;
      try {
        await waitFor(() => d.session().seq > seq + 3, `${kind}: screencast frames`);
      } catch (err) {
        const x = d.session();
        throw new Error(`${err.message}: seq ${seq} -> ${x.seq}, served ${x.servedSeq}, casting ${x.casting}, pendingAck ${x.pendingAck}, ` +
          `lastFrameAt ${Date.now() - x.lastFrameAt} ms ago, client width ${await d.frameWidth()}, url ${x.page.url()}`);
      }
    }
    await waitFor(async () => (await r.frameWidth()) === 1536, "retina frames at 2x");
    await waitFor(async () => (await a.frameWidth()) === 1024, "normal frames at 1x");
    assert.deepEqual([...manager.browsers.keys()].sort(), [1, 2]);
    // Once the retina iPad is gone for a while, its Chromium is closed.
    await r.sleep();
    await manager.close(r.device);
    const now = Date.now();
    await manager.closeUnusedBrowsers(now);
    await manager.closeUnusedBrowsers(now + 61000);
    assert.deepEqual([...manager.browsers.keys()], [1]);
    await r.context.close();
  });

  await step("an idle page costs no pictures, and a change still shows up right away", async () => {
    const requests = [];
    const record = (req) => requests.push({ path: new URL(req.url()).pathname, at: Date.now() });
    a.page.on("request", record);
    try {
      await a.go(`${siteUrl}later`);
      await waitFor(async () => (await a.title()) === "later", "page loaded");
      const loadedAt = Date.now();
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const quietFrom = Date.now();
      // Longer than the old 8 s frame long-poll, which re-sent the same picture.
      await new Promise((resolve) => setTimeout(resolve, 10000));
      const quiet = requests.filter((r) => r.at >= quietFrom);
      assert.equal(quiet.filter((r) => r.path === "/api/frame").length, 0, "no frames while the page stands still");
      assert.equal(quiet.filter((r) => r.path === "/api/state").length, 0, "no state polling");
      assert.ok(quiet.filter((r) => r.path === "/api/change").length <= 1, "at most one waiting request");
      // The page changes 14 s after loading; the iPad must fetch it promptly.
      await waitFor(() => a.session().page.textContent("#t").then((t) => t === "after", () => false), "page changed", 10000);
      const changedAt = Date.now();
      assert.ok(changedAt - loadedAt < 17000, "change seen in time");
      await waitFor(() => requests.some((r) => r.path === "/api/frame" && r.at >= changedAt - 500), "frame fetched after the change", 2000);
    } finally {
      a.page.off("request", record);
    }
  });

  await step("pages are told to reduce motion, so a blinking card costs no frames", async () => {
    const requests = [];
    const record = (req) => requests.push({ path: new URL(req.url()).pathname, at: Date.now() });
    a.page.on("request", record);
    try {
      await a.go(`${siteUrl}blink`);
      await waitFor(async () => (await a.title()) === "blink", "page loaded");
      assert.equal(await a.session().page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches), true);
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const from = Date.now();
      await new Promise((resolve) => setTimeout(resolve, 4000));
      const frames = requests.filter((r) => r.path === "/api/frame" && r.at >= from).length;
      assert.equal(frames, 0, `${frames} frames of a page that should stand still`);
    } finally {
      a.page.off("request", record);
    }
  });

  await step("no client-side script errors", async () => {
    assert.deepEqual(errors, []);
  });

  // `docker compose stop`, `down` and every update send SIGTERM: the gateway
  // must save each device's logins before Chromium goes away.
  await step("SIGTERM saves every device's logins before exiting", async () => {
    const probe = http.createServer();
    const free = await listen(probe);
    probe.close();
    const procData = await mkdtemp(path.join(os.tmpdir(), "oldslate-e2e-sigterm-"));
    const proc = spawn(process.execPath, [path.join(here, "..", "..", "src", "server.js")], {
      env: { ...process.env, OLDSLATE_TOKEN: TOKEN, DATA_DIR: procData, PORT: String(free) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const exited = new Promise((resolve) => proc.on("exit", (code, signal) => resolve({ code, signal })));
    try {
      const base = `http://127.0.0.1:${free}`;
      await waitFor(() => fetch(`${base}/health`).then((r) => r.ok, () => false), "spawned gateway up");
      const device = "cd".repeat(16);
      const res = await fetch(`${base}/api/session`, {
        method: "POST",
        headers: { cookie: `oldslate_token=${TOKEN}`, "content-type": "application/json", origin: base },
        body: JSON.stringify({ device, width: 800, height: 600, url: `${siteUrl}login?name=carol` }),
      });
      assert.equal(res.status, 200);
      proc.kill("SIGTERM");
      assert.deepEqual(await exited, { code: 0, signal: null });
      const saved = JSON.parse(await readFile(path.join(procData, `${device}.json`), "utf8"));
      assert.ok(saved.cookies.some((k) => k.name === "who" && k.value === "carol"), "carol's cookie saved on SIGTERM");
    } finally {
      proc.kill("SIGKILL");
      await rm(procData, { recursive: true, force: true });
    }
  });
} finally {
  await browser.close();
  await manager.shutdown();
  gateway.close();
  site.close();
  await rm(dataDir, { recursive: true, force: true });
}

if (failed) process.exit(1);
console.log("all multi-device checks passed");
