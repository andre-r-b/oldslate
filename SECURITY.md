# Security policy

## Reporting a vulnerability

Please report privately through GitHub:
[Report a vulnerability](https://github.com/andre-r-b/oldslate/security/advisories/new) (Security tab →
"Report a vulnerability"). Do not open a public issue for it.

Include what you did, what happened and which version (image tag or commit) you used. OldSlate is a
spare-time project: expect a first answer within a week. Fixes go to `edge` first and into the next
release; the advisory is published once a fixed image is out.

## Supported versions

Only the newest release (`latest`) and `edge` (current `main`) get fixes. Older images are not
patched, and their Chromium ages with them: keep updating (`docker compose pull && docker compose up -d`).

## Scope

OldSlate is built for one household on a trusted LAN, with everyone who has the token trusted (see
[README, Security](README.md#security) and [Design decisions](README.md#design-decisions)).

In scope, for example:

- Using the gateway without the token, or getting the token or cookie from another origin.
- A web page opened in the remote browser reaching the client (script on the gateway's origin), the
  token, other devices' sessions or saved logins, or the host.
- Bypassing input validation, the `http(s)`-only URL rule, certificate checks, the download block or
  the security headers.
- The container running with more privileges than documented, or Chromium's sandbox being off while
  `CHROMIUM_SANDBOX` is not `0`.

Out of scope:

- Anything a token holder can do by design, including reaching hosts on the LAN.
- Plain HTTP between iPad and gateway being readable on the network (documented; use an HTTPS reverse
  proxy if that matters).
- Missing hardening that the README lists as left out on purpose (per-device tokens, rate limits,
  URL allowlists and similar).
- Running with `CHROMIUM_SANDBOX=0` or `IGNORE_HTTPS_ERRORS=1`, or with the port exposed to the
  internet.
- Vulnerabilities in Chromium itself: report those to the Chromium project. If OldSlate ships an
  outdated Playwright, that is in scope.
