// All settings come from the environment, are validated once at startup, and
// fail loudly: a gateway that silently runs with a bad value is worse than one
// that refuses to start.

function int(env, name, fallback, min, max) {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return n;
}

export function isHttpUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

// Icon files are named, not pathed: they must sit directly in the icons
// folder, so a bookmark cannot point the gateway at any other file.
const ICON_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpe?g)$/i;

// "Home Assistant=http://ha.lan:8123|ha.png, Mealie=http://mealie.lan:9000"
export function parseBookmarks(raw) {
  if (!raw) return [];
  return String(raw)
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const eq = entry.indexOf("=");
      if (eq < 1) throw new Error(`BOOKMARKS entry "${entry}" must look like Name=http://host`);
      const name = entry.slice(0, eq).trim();
      let url = entry.slice(eq + 1).trim();
      let icon = "";
      const bar = url.lastIndexOf("|");
      if (bar !== -1) {
        icon = url.slice(bar + 1).trim();
        url = url.slice(0, bar).trim();
        if (!ICON_NAME.test(icon)) {
          throw new Error(`BOOKMARKS entry "${name}": icon must be a .png or .jpg file name in the icons folder, got "${icon}"`);
        }
      }
      if (!isHttpUrl(url)) throw new Error(`BOOKMARKS entry "${name}" needs an http(s) URL`);
      return icon ? { name, url, icon } : { name, url };
    });
}

function oneOf(env, name, values) {
  const raw = env[name];
  if (raw === undefined || raw === "") return values[0];
  if (!values.includes(raw)) throw new Error(`${name} must be one of: ${values.join(", ")}`);
  return raw;
}

export function loadConfig(env = process.env) {
  const token = env.OLDSLATE_TOKEN || "";
  const insecure = env.OLDSLATE_INSECURE_NO_TOKEN === "1";
  if (!insecure && token.length < 16) {
    throw new Error(
      "OLDSLATE_TOKEN must be set to at least 16 characters (e.g. `openssl rand -hex 16`). " +
        "Anyone who can reach the gateway gets a browser inside your network."
    );
  }
  return {
    port: int(env, "PORT", 8787, 1, 65535),
    token: insecure ? "" : token,
    dataDir: env.DATA_DIR || "./data",
    bookmarks: parseBookmarks(env.BOOKMARKS),
    bookmarkView: oneOf(env, "BOOKMARK_VIEW", ["list", "tiles"]),
    iconsDir: env.BOOKMARK_ICONS_DIR || "./bookmark-icons",
    maxSessions: int(env, "MAX_SESSIONS", 4, 1, 50),
    idleMs: int(env, "SESSION_IDLE_MS", 30 * 60 * 1000, 10 * 1000, 7 * 24 * 3600 * 1000),
    jpegQuality: int(env, "JPEG_QUALITY", 80, 30, 100),
    // 1: retina iPads get normal-resolution frames too, so one Chromium serves all.
    maxDpr: int(env, "MAX_DPR", 2, 1, 2),
    // Pages are told the user prefers reduced motion, so dashboards that honour
    // it stop blinking LEDs and flowing lines: each animation step is a frame
    // to render, encode, send and decode.
    reduceMotion: env.REDUCE_MOTION !== "0",
    ignoreHttpsErrors: env.IGNORE_HTTPS_ERRORS === "1",
    chromiumSandbox: env.CHROMIUM_SANDBOX !== "0",
    locale: env.BROWSER_LOCALE || "de-DE",
    timezone: env.TZ || undefined,
  };
}
