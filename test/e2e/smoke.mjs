// End-to-end check: a simulated iPad 2 drives a real gateway against a local
// fixture page. Run: npm run e2e
import assert from "node:assert/strict";
import { copyFile, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { loadConfig } from "../../src/config.js";
import { createServer } from "../../src/server.js";
import { SessionManager } from "../../src/sessions.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const TOKEN = "e2e-token-0123456789";
const IPAD_UA = "Mozilla/5.0 (iPad; CPU OS 9_3_5 like Mac OS X) AppleWebKit/601.1.46 (KHTML, like Gecko) Version/9.0 Mobile/13G36 Safari/601.1";

const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

const fixtureHtml = await readFile(path.join(here, "fixture.html"));
const fixture = http.createServer((_req, res) => { res.setHeader("Content-Type", "text/html"); res.end(fixtureHtml); });
const fixtureUrl = `http://127.0.0.1:${await listen(fixture)}/`;

const dataDir = await mkdtemp(path.join(os.tmpdir(), "oldslate-e2e-"));
await copyFile(path.join(here, "..", "..", "public", "icons", "icon-76.png"), path.join(dataDir, "fixture.png"));
const config = loadConfig({
  OLDSLATE_TOKEN: TOKEN,
  DATA_DIR: dataDir,
  BOOKMARK_ICONS_DIR: dataDir,
  BOOKMARK_VIEW: "tiles",
  BOOKMARKS: `Fixture=${fixtureUrl}|fixture.png, Other=${fixtureUrl}?other`,
});
const manager = new SessionManager(config);
const gateway = createServer(config, manager);
const gw = `http://127.0.0.1:${await listen(gateway)}`;

const client = await chromium.launch();
const ctx = await client.newContext({ viewport: { width: 768, height: 1004 }, hasTouch: true, userAgent: IPAD_UA });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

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

const remotePage = () => [...manager.sessions.values()][0].page;
const liveFrame = () => page.evaluate(() => {
  const img = document.querySelector(".frame.live");
  const stage = document.getElementById("stage");
  return img && { natW: img.naturalWidth, natH: img.naturalHeight, w: img.width, h: img.height, stageW: stage.offsetWidth, stageH: stage.offsetHeight };
});
async function waitForFrameSize(width) {
  await page.waitForFunction((w) => {
    const img = document.querySelector(".frame.live");
    return img && img.naturalWidth === w;
  }, width, { timeout: 15000 });
}
async function waitFor(check, what, timeout = 10000) {
  const end = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

try {
  await step("security: no token → 401, health open", async () => {
    assert.equal((await fetch(`${gw}/`)).status, 401);
    assert.equal((await fetch(`${gw}/health`)).status, 200);
  });

  await step("security: token sets cookie; shell has CSP", async () => {
    const res = await fetch(`${gw}/?token=${TOKEN}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("set-cookie"), /HttpOnly/);
    assert.match(res.headers.get("content-security-policy"), /script-src 'self'/);
  });

  await step("security: cross-origin and non-JSON posts refused", async () => {
    const cookie = `oldslate_token=${TOKEN}`;
    const body = JSON.stringify({ device: "0".repeat(32), url: "http://x/" });
    const evil = await fetch(`${gw}/api/navigate`, { method: "POST", body, headers: { cookie, "content-type": "application/json", origin: "http://evil.example" } });
    assert.equal(evil.status, 403);
    const form = await fetch(`${gw}/api/navigate`, { method: "POST", body, headers: { cookie, "content-type": "text/plain" } });
    assert.equal(form.status, 415);
  });

  await page.goto(`${gw}/?token=${TOKEN}`);
  await page.fill("#address", fixtureUrl);
  await page.press("#address", "Enter");

  await step("portrait: frame is rendered 1:1 at 768 wide", async () => {
    await waitForFrameSize(768);
    const f = await liveFrame();
    assert.equal(f.natW, f.w, "displayed width equals rendered width");
    assert.equal(f.natH, f.h, "displayed height equals rendered height");
    assert.equal(f.natW, f.stageW);
    assert.equal(f.natH, f.stageH);
  });

  await step("bookmark tiles: icon or initial, in order, tap navigates", async () => {
    await page.click("#marksBtn");
    const tiles = await page.$$eval("#marks.tiles button", (els) => els.map((b) => ({
      label: b.querySelector(".label").textContent,
      icon: b.querySelector("img") ? b.querySelector("img").naturalWidth : 0,
      letter: b.querySelector(".letter") ? b.querySelector(".letter").textContent : "",
    })));
    assert.deepEqual(tiles, [{ label: "Fixture", icon: 76, letter: "" }, { label: "Other", icon: 0, letter: "O" }]);
    const box = await page.$eval("#marks.tiles button", (b) => [b.offsetWidth, b.offsetHeight]);
    assert.deepEqual(box, [112, 112]);
    await page.tap("#marks.tiles button:nth-child(2)");
    await remotePage().waitForURL(/\?other$/, { timeout: 10000 });
    assert.equal(await page.$eval("#marksShade", (el) => el.className), "");
  });

  await step("tap into a shadow-DOM password field opens the keyboard in password mode", async () => {
    await page.touchscreen.tap(100, 44 + 100);
    await page.waitForFunction(() => / kbd-open /.test(` ${document.body.className} `), null, { timeout: 10000 });
    assert.equal(await page.$eval("#text", (el) => el.type), "password");
  });

  await step("typed text arrives, Enter sends it first", async () => {
    await page.fill("#text", "pässwort!");
    await page.click("#enter");
    await page.waitForFunction(() => document.getElementById("text").value === "", null, { timeout: 10000 });
    const value = await remotePage().$eval("x-login", (el) => el.shadowRoot.querySelector("input").value);
    assert.equal(value, "pässwort!");
  });

  await step("Tab from a text field into a password field masks the typing box", async () => {
    await page.click("#kbdClose");
    await page.touchscreen.tap(100, 44 + 30);
    await page.waitForFunction(() => / kbd-open /.test(` ${document.body.className} `), null, { timeout: 10000 });
    assert.equal(await page.$eval("#text", (el) => el.type), "text");
    // Live: arrives without Send, and edits in the box are mirrored.
    const remoteUser = () => remotePage().$eval("#user", (el) => el.value);
    await page.fill("#text", "user");
    await waitFor(async () => (await remoteUser()) === "user", "remote field shows 'user'");
    await page.fill("#text", "usr");
    await waitFor(async () => (await remoteUser()) === "usr", "remote field shows 'usr'");
    await page.click("#tab");
    await page.waitForFunction(() => document.getElementById("text").type === "password", null, { timeout: 10000 });
    assert.equal(await page.$eval("#text", (el) => el.value), "");
    assert.equal(await remoteUser(), "usr");
  });

  await step("swipe scrolls the inner container under the finger", async () => {
    await page.click("#kbdClose");
    const cdp = await ctx.newCDPSession(page);
    const point = (y) => [{ x: 540, y }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(400) });
    for (let y = 380; y >= 150; y -= 20) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(y) });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(800);
    const top = await remotePage().$eval("#inner", (el) => el.scrollTop);
    assert.ok(top > 150, `inner scrollTop ${top}`);
  });

  await step("rotation to landscape re-renders 1:1 at 1024 wide", async () => {
    await page.setViewportSize({ width: 1024, height: 748 });
    await waitForFrameSize(1024);
    const f = await liveFrame();
    assert.equal(f.natW, f.w);
    assert.equal(f.natH, f.h);
    assert.equal(f.natH, 748 - 44);
  });

  await step("hiding the toolbar gives the page the full height", async () => {
    await page.click("#hide");
    await page.waitForFunction(() => {
      const img = document.querySelector(".frame.live");
      return img && img.naturalHeight === 748;
    }, null, { timeout: 15000 });
  });

  await step("closing a session saves logins, owner-only", async () => {
    const device = await page.evaluate(() => localStorage.getItem("oldslate.device"));
    await manager.close(device);
    const info = await stat(path.join(dataDir, `${device}.json`));
    assert.equal(info.mode & 0o777, 0o600);
  });

  await step("no client-side script errors", async () => {
    assert.deepEqual(errors, []);
  });
} finally {
  await client.close();
  await manager.shutdown();
  gateway.close();
  fixture.close();
  await rm(dataDir, { recursive: true, force: true });
}

if (failed) process.exit(1);
console.log("all e2e checks passed");
