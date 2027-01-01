import { createHash, timingSafeEqual } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.js";
import { InputError, applyInput, parseInput } from "./input.js";
import { HttpError, SessionManager, formatEvent, isDeviceId, parseViewport } from "./sessions.js";

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const COOKIE = "oldslate_token";
const MAX_BODY = 16 * 1024;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".json": "application/json" };

// The shell loads nothing from anywhere else and runs no inline script.
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; " +
  "frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

// Static files are read once at startup into a fixed map: no path from a
// request ever touches the filesystem.
function loadStatic(dir, prefix = "/") {
  const files = new Map();
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      for (const [k, v] of loadStatic(full, `${prefix}${name}/`)) files.set(k, v);
    } else if (TYPES[path.extname(name)]) {
      files.set(`${prefix}${name}`, { body: readFileSync(full), type: TYPES[path.extname(name)] });
    }
  }
  return files;
}

function digest(value) {
  return createHash("sha256").update(String(value)).digest();
}

const MAX_ICON = 512 * 1024;

// Bookmark icons are read once at startup, checked to really be PNG/JPEG, and
// served from memory under a numbered path. A missing or broken icon stops
// the start, like any other configuration error.
export function loadBookmarkIcons(bookmarks, dir) {
  const icons = new Map();
  bookmarks.forEach((b, i) => {
    if (!b.icon) return;
    const file = path.join(dir, b.icon);
    let body;
    try {
      if (statSync(file).size > MAX_ICON) throw new Error(`larger than ${MAX_ICON / 1024} KB`);
      body = readFileSync(file);
    } catch (err) {
      throw new Error(`bookmark icon ${file}: ${err.code === "ENOENT" ? "file not found" : err.message}`);
    }
    const png = body.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const jpeg = body.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    if (!png && !jpeg) throw new Error(`bookmark icon ${file} is not a PNG or JPEG image`);
    icons.set(`/bookmark-icons/${i}`, { body, type: png ? "image/png" : "image/jpeg" });
  });
  return icons;
}

export function createServer(config, manager) {
  const files = loadStatic(PUBLIC_DIR);
  files.set("/", files.get("/index.html"));
  const icons = loadBookmarkIcons(config.bookmarks, config.iconsDir);
  for (const [key, icon] of icons) files.set(key, icon);
  const bookmarks = config.bookmarks.map((b, i) => ({
    name: b.name,
    url: b.url,
    icon: icons.has(`/bookmark-icons/${i}`) ? `/bookmark-icons/${i}` : "",
  }));
  const tokenDigest = config.token ? digest(config.token) : null;

  const tokenOk = (candidate) =>
    typeof candidate === "string" && candidate !== "" && timingSafeEqual(digest(candidate), tokenDigest);

  function cookieToken(req) {
    for (const part of String(req.headers.cookie || "").split(";")) {
      const eq = part.indexOf("=");
      if (eq !== -1 && part.slice(0, eq).trim() === COOKIE) {
        try {
          return decodeURIComponent(part.slice(eq + 1).trim());
        } catch {
          return "";
        }
      }
    }
    return "";
  }

  // Open the gateway once as /?token=SECRET; after that a cookie carries it.
  // On iOS 9 a home-screen app has its own cookie jar, so the URL saved to the
  // home screen keeps the ?token=.
  function authorize(req, res, url) {
    if (!tokenDigest) return true;
    if (tokenOk(url.searchParams.get("token"))) {
      res.setHeader("Set-Cookie", `${COOKIE}=${encodeURIComponent(config.token)}; Path=/; Max-Age=315360000; HttpOnly; SameSite=Lax`);
      return true;
    }
    return tokenOk(cookieToken(req));
  }

  function send(res, status, body, type) {
    res.statusCode = status;
    res.setHeader("Content-Type", type);
    res.end(body);
  }

  function json(res, status, data) {
    res.setHeader("Cache-Control", "no-store");
    send(res, status, JSON.stringify(data), "application/json; charset=utf-8");
  }

  function readJson(req) {
    return new Promise((resolve, reject) => {
      // Requiring JSON means a cross-site form cannot post here; browsers only
      // send this content type cross-origin after a CORS preflight we never allow.
      if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) {
        reject(new HttpError(415, "expected application/json"));
        return;
      }
      let size = 0;
      const chunks = [];
      req.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY) {
          reject(new HttpError(413, "request too large"));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
          resolve(body && typeof body === "object" ? body : {});
        } catch {
          reject(new HttpError(400, "invalid JSON"));
        }
      });
      req.on("error", reject);
    });
  }

  function device(value) {
    if (!isDeviceId(value)) throw new HttpError(400, "invalid device id");
    return value;
  }

  const routes = {
    "GET /api/config": async () => ({ bookmarks, bookmarkView: config.bookmarkView }),
    "POST /api/session": async (body) => manager.open(device(body.device), parseViewport(body, config.maxDpr), body.url, body.resume === true),
    "GET /api/state": async (_body, url) => manager.describe(await manager.use(device(url.searchParams.get("device")))),
    "GET /api/change": async (_body, url) =>
      manager.change(await manager.use(device(url.searchParams.get("device"))), String(url.searchParams.get("key") || "")),
    "POST /api/input": async (body) => {
      const cmd = parseInput(body);
      const s = await manager.use(device(body.device));
      return applyInput(s.page, s.viewport, cmd);
    },
    "POST /api/navigate": async (body) => manager.navigate(await manager.use(device(body.device)), body.url),
    "POST /api/history": async (body) => manager.history(await manager.use(device(body.device)), body.action),
    "POST /api/restart": async (body) => manager.restart(await manager.use(device(body.device))),
  };

  return http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    const url = new URL(req.url, "http://gateway");

    if (req.method === "GET" && url.pathname === "/health") {
      json(res, 200, { ok: true });
      return;
    }
    if (!authorize(req, res, url)) {
      send(res, 401, "Unauthorized. Open this gateway once as /?token=<OLDSLATE_TOKEN>.", "text/plain; charset=utf-8");
      return;
    }

    try {
      if (req.method === "GET" && url.pathname === "/api/frame") {
        const s = await manager.use(device(url.searchParams.get("device")));
        const { jpeg } = await manager.frame(s);
        res.setHeader("Cache-Control", "no-store");
        send(res, 200, jpeg, "image/jpeg");
        return;
      }

      const route = routes[`${req.method} ${url.pathname}`];
      if (route) {
        // Same-origin check on top of the token: a page elsewhere must not be
        // able to drive the gateway even if it somehow had the cookie sent.
        const origin = req.headers.origin;
        if (req.method === "POST" && origin && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`) {
          throw new HttpError(403, "cross-origin request refused");
        }
        const body = req.method === "POST" ? await readJson(req) : {};
        json(res, 200, await route(body, url));
        return;
      }

      const file = req.method === "GET" ? files.get(url.pathname) : null;
      if (file) {
        res.setHeader("Cache-Control", "no-cache");
        if (file.type.startsWith("text/html")) res.setHeader("Content-Security-Policy", CSP);
        send(res, 200, file.body, file.type);
        return;
      }
      send(res, 404, "Not found", "text/plain; charset=utf-8");
    } catch (err) {
      if (err instanceof HttpError || err instanceof InputError) {
        json(res, err.status, { error: err.message });
        return;
      }
      console.error(`${req.method} ${url.pathname}:`, err);
      if (!res.headersSent) json(res, 500, { error: "internal error" });
      else res.end();
    }
  });
}

// Started directly (not imported by tests).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let config, manager, server;
  try {
    config = loadConfig();
    if (!config.token) console.warn("WARNING: running WITHOUT a token. Anyone who can reach this port can use it.");
    manager = new SessionManager(config, { log: (line) => console.log(line) });
    server = createServer(config, manager);
  } catch (err) {
    console.error(`Configuration error: ${err.message}`);
    process.exit(1);
  }
  server.listen(config.port, "0.0.0.0", () => {
    console.log(formatEvent("start", { url: `http://0.0.0.0:${config.port}` }));
  });
  const stop = async (signal) => {
    console.log(formatEvent("stop", { signal }));
    server.close();
    await manager.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
