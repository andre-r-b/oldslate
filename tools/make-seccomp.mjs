// Writes seccomp-chromium.json: Docker's default seccomp profile plus the
// syscalls Chromium's sandbox needs (clone, unshare, setns, chroot). Docker
// allows those only with CAP_SYS_ADMIN / CAP_SYS_CHROOT, which the container
// does not have. The kernel still checks capabilities: they only succeed inside
// the new user namespace Chromium creates for its renderers.
//
// Usage: node tools/make-seccomp.mjs <docker default.json>
// Source: https://github.com/moby/profiles/blob/main/seccomp/default.json (Apache-2.0)
import { readFileSync, writeFileSync } from "node:fs";

const source = process.argv[2];
if (!source) {
  console.error("usage: node tools/make-seccomp.mjs <path to Docker's seccomp default.json>");
  process.exit(1);
}
const profile = JSON.parse(readFileSync(source, "utf8"));
if (profile.defaultAction !== "SCMP_ACT_ERRNO" || !Array.isArray(profile.syscalls)) {
  console.error("not a Docker default seccomp profile");
  process.exit(1);
}
profile.syscalls.push({
  names: ["chroot", "clone", "setns", "unshare"],
  action: "SCMP_ACT_ALLOW",
  comment: "OldSlate: Chromium sandbox (user/pid/net namespaces) without CAP_SYS_ADMIN",
});
writeFileSync(new URL("../seccomp-chromium.json", import.meta.url), `${JSON.stringify(profile, null, 2)}\n`);
console.log("wrote seccomp-chromium.json");
