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

// "Home Assistant=http://ha.lan:8123, Mealie=http://mealie.lan:9000"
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
      const url = entry.slice(eq + 1).trim();
      if (!isHttpUrl(url)) throw new Error(`BOOKMARKS entry "${name}" needs an http(s) URL`);
      return { name, url };
    });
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
    maxSessions: int(env, "MAX_SESSIONS", 4, 1, 50),
    idleMs: int(env, "SESSION_IDLE_MS", 30 * 60 * 1000, 10 * 1000, 7 * 24 * 3600 * 1000),
    jpegQuality: int(env, "JPEG_QUALITY", 80, 30, 100),
    ignoreHttpsErrors: env.IGNORE_HTTPS_ERRORS === "1",
    chromiumSandbox: env.CHROMIUM_SANDBOX !== "0",
    locale: env.BROWSER_LOCALE || "de-DE",
    timezone: env.TZ || undefined,
  };
}
