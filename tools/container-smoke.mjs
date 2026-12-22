// Smoke test for a running gateway container: open a session, fetch a frame,
// then check Chromium's sandbox inside the container (tools/check-sandbox.mjs).
// Used by CI; works locally against `docker compose -p oldslatetest up -d` too.
//
//   OLDSLATE_TOKEN=... node tools/container-smoke.mjs [base url] [container]
//   ENV_FILE=path/to/.env node tools/container-smoke.mjs
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

let token = process.env.OLDSLATE_TOKEN || "";
if (process.env.ENV_FILE) {
  const line = readFileSync(process.env.ENV_FILE, "utf8").split("\n").find((l) => l.startsWith("OLDSLATE_TOKEN="));
  token = line ? line.slice("OLDSLATE_TOKEN=".length).trim() : "";
}
if (!token) {
  console.error("set OLDSLATE_TOKEN or ENV_FILE");
  process.exit(2);
}
const base = process.argv[2] || "http://127.0.0.1:8787";
const container = process.argv[3] || "oldslate";
const device = "0123456789abcdef0123456789abcdef";

function fail(message) {
  console.error(`container smoke test FAILED: ${message}`);
  process.exit(1);
}

// Wait for the gateway (first start of Chromium can take a while on arm64).
for (let i = 0; ; i++) {
  const ok = await fetch(`${base}/health`).then((r) => r.ok, () => false);
  if (ok) break;
  if (i >= 60) fail("gateway did not come up");
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

const login = await fetch(`${base}/?token=${encodeURIComponent(token)}`);
if (!login.ok) fail(`token refused (${login.status})`);
const cookie = (login.headers.get("set-cookie") || "").split(";")[0];

// The page is the gateway's own health endpoint: a real http page that needs
// no network access beyond the container.
const session = await fetch(`${base}/api/session`, {
  method: "POST",
  headers: { cookie, "content-type": "application/json", origin: base },
  body: JSON.stringify({ device, width: 768, height: 960, dpr: 1, url: "http://127.0.0.1:8787/health" }),
});
if (!session.ok) fail(`session: ${session.status} ${await session.text()}`);
console.log("session:", await session.text());

const frame = await fetch(`${base}/api/frame?device=${device}&n=1`, { headers: { cookie } });
const jpeg = Buffer.from(await frame.arrayBuffer());
if (!frame.ok || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) fail(`no JPEG frame (${frame.status})`);
console.log(`frame: ${jpeg.length} bytes`);

const check = spawnSync("docker", ["exec", "-i", container, "node", "--input-type=module", "-"], {
  input: readFileSync(new URL("check-sandbox.mjs", import.meta.url)),
  stdio: ["pipe", "inherit", "inherit"],
});
process.exit(check.status ?? 1);
