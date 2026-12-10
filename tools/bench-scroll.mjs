// Scroll benchmark: an iPad-like client pulls frames while scrolling.
// Reports frames Chromium encoded vs frames the client actually received.
import http from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../src/config.js";
import { SessionManager } from "../src/sessions.js";
import { applyInput, parseInput } from "../src/input.js";

const rows = Array.from({ length: 400 }, (_, i) => `<p style="margin:0;padding:8px;border-bottom:1px solid #ccc">Row ${i} — Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>`).join("");
const fixture = http.createServer((_q, r) => { r.setHeader("Content-Type", "text/html"); r.end(`<!doctype html><body style="margin:0;font:16px sans-serif">${rows}</body>`); });
await new Promise((r) => fixture.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${fixture.address().port}/`;

const dataDir = await mkdtemp(path.join(os.tmpdir(), "oldslate-bench-"));
const manager = new SessionManager(loadConfig({ OLDSLATE_TOKEN: "bench-token-0123456789", DATA_DIR: dataDir, JPEG_QUALITY: process.env.JPEG_QUALITY }));
const device = "0123456789abcdef0123456789abcdef";
await manager.open(device, { width: 768, height: 960, dpr: 1 }, url);
const s = await manager.use(device);
await manager.frame(s);
await new Promise((r) => setTimeout(r, 1000));

const DECODE_MS = 60; // an A5 decoding a 768x960 JPEG
const GAP_MS = Number(process.env.GAP_MS ?? 120);
const DURATION = 4000;
const seq0 = s.seq;
let served = 0, bytes = 0, running = true;
const scrollTop = () => s.page.evaluate(() => window.scrollY);

const client = (async () => {
  while (running) {
    const { jpeg } = await manager.frame(s);
    served += 1;
    bytes += jpeg.length;
    await new Promise((r) => setTimeout(r, DECODE_MS + GAP_MS));
  }
})();
const cpu0 = process.cpuUsage();
const t0 = Date.now();
while (Date.now() - t0 < DURATION) {
  await applyInput(s.page, s.viewport, parseInput({ type: "scroll", x: 0.5, y: 0.5, dx: 0, dy: 40 }));
  await new Promise((r) => setTimeout(r, 40)); // finger moving ~1000 px/s
}
running = false;
await client;
console.log(JSON.stringify({
  gapMs: GAP_MS,
  encodedFps: +((s.seq - seq0) / (DURATION / 1000)).toFixed(1),
  servedFps: +(served / (DURATION / 1000)).toFixed(1),
  avgFrameKB: Math.round(bytes / served / 1024),
  scrolledPx: await scrollTop(),
  nodeCpuMs: Math.round((process.cpuUsage(cpu0).user) / 1000),
}));
await manager.shutdown();
fixture.close();
await rm(dataDir, { recursive: true, force: true });
