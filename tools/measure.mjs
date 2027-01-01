// Load measurement: CPU, memory, frame rate, frame size and tap-to-frame
// latency for typical use, with an iPad-like client pulling frames.
//
// Runs a gateway of its own (no HTTP, no token, nothing saved) against test
// pages it serves itself, so it never touches a running OldSlate. Meant to run
// in a throwaway container of the published image, whose cgroup then holds
// exactly this measurement:
//
//   docker run --rm -i --init --shm-size 512m --cap-drop ALL \
//     --security-opt no-new-privileges:true --security-opt seccomp=./seccomp-chromium.json \
//     -e JPEG_QUALITY=60 -e "MEASURE_URLS=http://homeassistant.lan:8123,http://recipes.lan:9000" \
//     ghcr.io/andre-r-b/oldslate node --input-type=module - < tools/measure.mjs
//
// Takes about six minutes, plus one minute per URL. Options (-e):
//   MEASURE_URLS   real pages, comma-separated without spaces, each measured as a still display
//   JPEG_QUALITY   as in .env (default 80)
//   MEASURE_SCALE  0.2 shortens every phase for a quick try
// The OldSlate already running on the host shares its CPU: numbers are
// cleanest while its iPad sleeps. Outside a container (`node tools/measure.mjs`)
// frame rates and latency still come out, CPU and memory may not.
import http from "node:http";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { pathToFileURL } from "node:url";

// Inside the image the code is in /app (the working directory); from a
// checkout it is next to tools/.
const script = process.argv[1] && process.argv[1].endsWith("measure.mjs") ? process.argv[1] : null;
const besideScript = script && path.join(path.dirname(script), "..");
const root = besideScript && existsSync(path.join(besideScript, "src", "sessions.js")) ? besideScript : process.cwd();
const load = (rel) => import(pathToFileURL(path.join(root, rel)).href);
const { loadConfig } = await load("src/config.js");
const { SessionManager } = await load("src/sessions.js");
const { applyInput, parseInput } = await load("src/input.js");

const SCALE = Number(process.env.MEASURE_SCALE || 1);
const secs = (n) => Math.max(2, Math.round(n * SCALE)) * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const VIEWPORT = { width: 768, height: 960, dpr: 1 }; // iPad 2 portrait, toolbar shown
const DECODE_MS = 60; // an A5 decoding a 768x960 JPEG
const IDLE_GAP_MS = 120; // client pause between frames when nobody touches the page

// ---- test pages ------------------------------------------------------------

const rows = Array.from({ length: 400 }, (_, i) => `<p style="margin:0;padding:8px;border-bottom:1px solid #ccc">Row ${i}: Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>`).join("");
const pages = {
  // Text, still.
  "/static": `<body style="margin:0;font:16px sans-serif;padding:20px"><h1>Static</h1>${rows.slice(0, 4000)}</body>`,
  // A dashboard: twelve cards with values and a chart, updated every second.
  "/dashboard": `<body style="margin:0;font:16px sans-serif;background:#eee">
    <div id="g" style="display:flex;flex-wrap:wrap;padding:8px"></div>
    <script>
      const g = document.getElementById("g");
      for (let i = 0; i < 12; i++) g.insertAdjacentHTML("beforeend",
        '<div style="width:230px;height:150px;margin:8px;background:#fff;border-radius:8px;padding:10px;box-sizing:border-box">' +
        '<div>Sensor ' + i + '</div><div class="v" style="font-size:32px">-</div><canvas width="200" height="50"></canvas></div>');
      const hist = Array.from({ length: 12 }, () => []);
      setInterval(() => {
        document.querySelectorAll(".v").forEach((el, i) => {
          const v = 20 + 5 * Math.sin(Date.now() / 5000 + i) + Math.random();
          el.textContent = v.toFixed(1) + " °C";
          const h = hist[i]; h.push(v); if (h.length > 40) h.shift();
          const c = el.nextElementSibling.getContext("2d");
          c.clearRect(0, 0, 200, 50); c.beginPath();
          h.forEach((y, x) => c.lineTo(x * 5, 50 - (y - 14) * 3)); c.stroke();
        });
      }, 1000);
    </script></body>`,
  // Long text for scrolling.
  "/scroll": `<body style="margin:0;font:16px sans-serif">${rows}</body>`,
  // A tap flips the background, so the next frame shows the tap's result.
  "/tap": `<body style="margin:0;height:100vh" onclick="this.style.background = this.style.background === 'black' ? 'white' : 'black'"></body>`,
};
const site = http.createServer((req, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(`<!doctype html><meta charset="utf-8">${pages[req.url] || "not found"}`);
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const pageUrl = (p) => `http://127.0.0.1:${site.address().port}${p}`;

// ---- CPU and memory of this container ---------------------------------------

const CG = "/sys/fs/cgroup";
async function cgroupCpuUs() {
  try {
    return Number(/usage_usec (\d+)/.exec(await readFile(`${CG}/cpu.stat`, "utf8"))[1]);
  } catch {
    return null;
  }
}
async function cgroupMemMB() {
  try {
    // memory.current includes page cache; subtract the reclaimable file part.
    const current = Number(await readFile(`${CG}/memory.current`, "utf8"));
    const file = Number(/^file (\d+)/m.exec(await readFile(`${CG}/memory.stat`, "utf8"))[1]);
    return Math.round((current - file) / 1048576);
  } catch {
    return null;
  }
}
// Proportional set size of all processes we can read: shared pages are split
// between the processes sharing them, so the sum is the real footprint.
async function pssMB() {
  let kb = 0, n = 0;
  for (const pid of await readdir("/proc").catch(() => [])) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      kb += Number(/^Pss:\s+(\d+)/m.exec(await readFile(`/proc/${pid}/smaps_rollup`, "utf8"))[1]);
      n += 1;
    } catch {}
  }
  return n ? Math.round(kb / 1024) : null;
}
const cores = os.availableParallelism ? os.availableParallelism() : os.cpus().length;

async function during(ms, work) {
  const cpu0 = await cgroupCpuUs();
  const t0 = Date.now();
  const extra = await work(ms);
  const elapsed = Date.now() - t0;
  const cpu1 = await cgroupCpuUs();
  const cpu = cpu0 === null ? null : (cpu1 - cpu0) / 1000 / elapsed; // cores busy
  return {
    cpuPctOfOneCore: cpu === null ? null : Math.round(cpu * 100),
    cpuPctOfHost: cpu === null ? null : Math.round((cpu / cores) * 100),
    memMB: await cgroupMemMB(),
    pssMB: await pssMB(),
    ...extra,
  };
}

// ---- iPad-like client ---------------------------------------------------------

// idle: like the client when nobody touches the page, it asks whether
// anything changed and only then fetches a frame. Otherwise (finger down)
// frames come back to back.
function pullFrames(manager, s, gapMs, idle = false) {
  let running = true, frames = 0, bytes = 0, requests = 0, key = "";
  const done = (async () => {
    while (running) {
      const { jpeg } = await manager.frame(s);
      requests += 1;
      frames += 1;
      bytes += jpeg.length;
      await sleep(DECODE_MS + gapMs);
      while (idle && running) {
        const c = await manager.change(s, key);
        requests += 1;
        key = c.key;
        if (c.changed) break;
      }
    }
  })();
  return {
    async stop(ms) {
      running = false;
      await Promise.race([done, sleep(100)]); // a wait for a change may be under way
      const perMin = (n) => +(n / (ms / 60000)).toFixed(1);
      return { fps: +(frames / (ms / 1000)).toFixed(1), frameKB: frames ? Math.round(bytes / frames / 1024) : 0, requestsPerMin: perMin(requests) };
    },
  };
}

let deviceCounter = 0;
const newDevice = () => (++deviceCounter).toString(16).padStart(32, "0");

async function withManager(env, fn) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "oldslate-measure-"));
  const manager = new SessionManager(loadConfig({ OLDSLATE_TOKEN: "measure-only-token", DATA_DIR: dataDir, MAX_SESSIONS: "8", ...env }));
  try {
    return await fn(manager);
  } finally {
    await manager.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
}
async function openOn(manager, p) {
  const device = newDevice();
  await manager.open(device, VIEWPORT, pageUrl(p));
  const s = await manager.use(device);
  await manager.frame(s);
  await sleep(1500);
  return s;
}

// ---- phases -------------------------------------------------------------------

const results = { host: { cores, arch: process.arch, node: process.version }, jpegQuality: Number(process.env.JPEG_QUALITY || 80) };
const log = (name, r) => {
  results[name] = r;
  console.log(`${name.padEnd(22)} ${JSON.stringify(r)}`);
};

await withManager({ JPEG_QUALITY: process.env.JPEG_QUALITY }, async (manager) => {
  log("idle, no session", await during(secs(15), sleep));

  const s = await openOn(manager, "/static");
  log("1 session, still page", await during(secs(30), async (ms) => {
    const c = pullFrames(manager, s, IDLE_GAP_MS, true);
    await sleep(ms);
    return c.stop(ms);
  }));

  await manager.navigate(s, pageUrl("/dashboard"));
  await sleep(2000);
  log("live dashboard", await during(secs(60), async (ms) => {
    const c = pullFrames(manager, s, IDLE_GAP_MS, true);
    await sleep(ms);
    return c.stop(ms);
  }));

  await manager.navigate(s, pageUrl("/scroll"));
  await sleep(2000);
  log("scrolling", await during(secs(20), async (ms) => {
    const c = pullFrames(manager, s, 0); // no pause while the finger is down
    const end = Date.now() + ms;
    while (Date.now() < end) {
      await applyInput(s.page, s.viewport, parseInput({ type: "scroll", x: 0.5, y: 0.5, dy: 40, dx: 0 }));
      await sleep(40); // finger moving about 1000 px/s
    }
    return c.stop(ms);
  }));

  // Tap to the frame that shows it, measured in the gateway (add Wi-Fi and the
  // iPad's decode, about 60 ms, for what the hand sees).
  await manager.navigate(s, pageUrl("/tap"));
  await sleep(1500);
  await manager.frame(s);
  const times = [];
  for (let i = 0; i < Math.max(5, Math.round(20 * SCALE)); i++) {
    const seq = s.seq;
    const t0 = performance.now();
    await applyInput(s.page, s.viewport, parseInput({ type: "tap", x: 0.5, y: 0.5 }));
    let f;
    do f = await manager.frame(s); while (f.seq === seq);
    times.push(performance.now() - t0);
    await sleep(800);
  }
  times.sort((a, b) => a - b);
  log("tap to frame (ms)", { median: Math.round(times[times.length >> 1]), p90: Math.round(times[Math.floor(times.length * 0.9)]), max: Math.round(times[times.length - 1]) });

  // Memory per session: more devices on the still page.
  const mem = [await pssMB()];
  for (let n = 2; n <= 3; n++) {
    await openOn(manager, "/static");
    await sleep(3000);
    mem.push(await pssMB());
  }
  log("memory by sessions", mem[0] === null ? { pssMB: null } : {
    pssMB: { "1": mem[0], "2": mem[1], "3": mem[2] },
    perExtraSessionMB: Math.round((mem[2] - mem[0]) / 2),
  });
});

// Real pages (MEASURE_URLS, comma-separated): each in a session of its own,
// as a still display, for what it costs on top of an empty gateway. Pages
// behind a login show their login page, which is still far closer to the real
// app than the test pages.
const urls = (process.env.MEASURE_URLS || "").split(",").map((u) => u.trim()).filter(Boolean);
for (const url of urls) {
  if (!/^https?:\/\//.test(url)) {
    console.log(`skipped ${url}: not http(s)`);
    continue;
  }
  await withManager({ JPEG_QUALITY: process.env.JPEG_QUALITY, IGNORE_HTTPS_ERRORS: process.env.IGNORE_HTTPS_ERRORS }, async (manager) => {
    await manager.browser(VIEWPORT.dpr);
    await sleep(1000);
    const before = await pssMB();
    const device = newDevice();
    await manager.open(device, VIEWPORT, url);
    const s = await manager.use(device);
    await sleep(5000); // let the app finish loading
    const r = await during(secs(30), async (ms) => {
      const c = pullFrames(manager, s, IDLE_GAP_MS, true);
      await sleep(ms);
      return c.stop(ms);
    });
    log(new URL(url).host, { ...r, sessionMB: before === null || r.pssMB === null ? null : r.pssMB - before });
  });
}

// Frame size by JPEG quality, on the dashboard (text, numbers, lines).
const sizes = {};
for (const q of [50, 60, 70, 80, 90]) {
  sizes[q] = await withManager({ JPEG_QUALITY: String(q) }, async (manager) => {
    const s = await openOn(manager, "/dashboard");
    const c = pullFrames(manager, s, IDLE_GAP_MS, true);
    await sleep(secs(5));
    return (await c.stop(secs(5))).frameKB;
  });
}
log("frame KB by quality", sizes);

site.close();
console.log("\nJSON " + JSON.stringify(results));
