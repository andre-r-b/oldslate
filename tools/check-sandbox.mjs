// Checks inside the running gateway container that Chromium's sandbox is active:
// every renderer runs in its own user namespace under seccomp-bpf, and no
// Chromium process was started with --no-sandbox. Exits 1 otherwise.
//
// tools/ is not in the image, so pipe the script in (after a page was opened,
// so that a renderer exists):
//   docker exec -i oldslate node --input-type=module - < tools/check-sandbox.mjs
import { readdirSync, readFileSync, readlinkSync } from "node:fs";

const own = readlinkSync("/proc/self/ns/user");
const problems = [];
let renderers = 0;

for (const pid of readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
  let cmd, status;
  try {
    cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8");
    status = readFileSync(`/proc/${pid}/status`, "utf8");
  } catch {
    continue; // exited meanwhile
  }
  if (!cmd.includes("chrome")) continue;
  const type = (cmd.match(/--type=([a-z-]+)/) || [, "browser"])[1];
  const seccomp = (status.match(/Seccomp:\s+(\d)/) || [])[1];
  let ownUserns;
  try {
    ownUserns = readlinkSync(`/proc/${pid}/ns/user`) !== own;
  } catch {
    ownUserns = true; // not even visible from here
  }
  console.log(`${type.padEnd(12)} ${ownUserns ? "own userns " : "same userns"}  seccomp ${seccomp}`);
  if (cmd.includes("--no-sandbox")) problems.push(`${type} (pid ${pid}) runs with --no-sandbox`);
  if (type === "renderer") {
    renderers++;
    if (!ownUserns) problems.push(`renderer (pid ${pid}) shares the gateway's user namespace`);
    if (seccomp !== "2") problems.push(`renderer (pid ${pid}) has no seccomp filter`);
  }
}

if (!renderers) problems.push("no renderer running: open a page first");
if (problems.length) {
  console.error(`Chromium sandbox check FAILED:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`Chromium sandbox active (${renderers} renderer${renderers === 1 ? "" : "s"})`);
