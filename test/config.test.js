import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isHttpUrl, loadConfig, parseBookmarks } from "../src/config.js";

describe("loadConfig", () => {
  const token = "0123456789abcdef";

  it("refuses to start without a token", () => {
    assert.throws(() => loadConfig({}), /OLDSLATE_TOKEN/);
    assert.throws(() => loadConfig({ OLDSLATE_TOKEN: "short" }), /OLDSLATE_TOKEN/);
  });

  it("runs open only when explicitly asked to", () => {
    assert.equal(loadConfig({ OLDSLATE_INSECURE_NO_TOKEN: "1" }).token, "");
  });

  it("applies defaults", () => {
    const c = loadConfig({ OLDSLATE_TOKEN: token });
    assert.equal(c.port, 8787);
    assert.equal(c.jpegQuality, 80);
    assert.equal(c.maxDpr, 2);
    assert.equal(c.reduceMotion, true);
    assert.equal(loadConfig({ OLDSLATE_TOKEN: token, REDUCE_MOTION: "0" }).reduceMotion, false);
    assert.equal(c.ignoreHttpsErrors, false);
    assert.equal(c.bookmarkView, "list");
  });

  it("accepts only known bookmark views", () => {
    assert.equal(loadConfig({ OLDSLATE_TOKEN: token, BOOKMARK_VIEW: "tiles" }).bookmarkView, "tiles");
    assert.throws(() => loadConfig({ OLDSLATE_TOKEN: token, BOOKMARK_VIEW: "grid" }), /BOOKMARK_VIEW/);
  });

  it("rejects out-of-range numbers", () => {
    assert.throws(() => loadConfig({ OLDSLATE_TOKEN: token, JPEG_QUALITY: "5" }), /JPEG_QUALITY/);
    assert.throws(() => loadConfig({ OLDSLATE_TOKEN: token, MAX_DPR: "3" }), /MAX_DPR/);
    assert.throws(() => loadConfig({ OLDSLATE_TOKEN: token, PORT: "abc" }), /PORT/);
  });
});

describe("parseBookmarks", () => {
  it("parses name=url pairs", () => {
    assert.deepEqual(parseBookmarks("Home Assistant=http://ha.lan:8123, Mealie=https://mealie.lan/"), [
      { name: "Home Assistant", url: "http://ha.lan:8123" },
      { name: "Mealie", url: "https://mealie.lan/" },
    ]);
  });

  it("keeps = inside the URL", () => {
    assert.equal(parseBookmarks("Search=https://x.org/?q=a")[0].url, "https://x.org/?q=a");
  });

  it("takes an icon file name after |", () => {
    assert.deepEqual(parseBookmarks("HA=http://ha.lan:8123|home-assistant.png, Mealie=http://m.lan | mealie.JPG"), [
      { name: "HA", url: "http://ha.lan:8123", icon: "home-assistant.png" },
      { name: "Mealie", url: "http://m.lan", icon: "mealie.JPG" },
    ]);
  });

  it("refuses icon paths and other file types", () => {
    assert.throws(() => parseBookmarks("HA=http://ha.lan|../../etc/passwd.png"), /icon/);
    assert.throws(() => parseBookmarks("HA=http://ha.lan|sub/ha.png"), /icon/);
    assert.throws(() => parseBookmarks("HA=http://ha.lan|.hidden.png"), /icon/);
    assert.throws(() => parseBookmarks("HA=http://ha.lan|ha.svg"), /icon/);
    assert.throws(() => parseBookmarks("HA=http://ha.lan|"), /icon/);
  });

  it("rejects non-http URLs and malformed entries", () => {
    assert.throws(() => parseBookmarks("Bad=javascript:alert(1)"));
    assert.throws(() => parseBookmarks("http://no-name"));
  });
});

describe("isHttpUrl", () => {
  it("accepts only http and https", () => {
    assert.equal(isHttpUrl("http://ha.lan:8123/"), true);
    assert.equal(isHttpUrl("file:///etc/passwd"), false);
    assert.equal(isHttpUrl("chrome://settings"), false);
    assert.equal(isHttpUrl("not a url"), false);
  });
});
