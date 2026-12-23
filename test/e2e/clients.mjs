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
  res.end(`<!doctype html><title>user:${who ? who[1] : "none"}</title><h1>${who ? who[1] : "none"}</h1>`);
});
const siteUrl = `http://127.0.0.1:${await listen(site)}/`;

const dataDir = await mkdtemp(path.join(os.tmpdir(), "oldslate-e2e-clients-"));
const config = loadConfig({ OLDSLATE_TOKEN: TOKEN, DATA_DIR: dataDir, BOOKMARKS: `Site=${siteUrl}`, MAX_SESSIONS: "2" });
const manager = new SessionManager(config);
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
async function ipad(width, height) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, userAgent: IPAD_UA });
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
