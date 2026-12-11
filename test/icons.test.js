import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadBookmarkIcons } from "../src/server.js";

const dir = mkdtempSync(path.join(os.tmpdir(), "oldslate-icons-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
writeFileSync(path.join(dir, "ha.png"), PNG);
writeFileSync(path.join(dir, "mealie.jpg"), JPEG);
writeFileSync(path.join(dir, "fake.png"), "<svg onload=alert(1)>");
writeFileSync(path.join(dir, "huge.png"), Buffer.concat([PNG, Buffer.alloc(600 * 1024)]));

const mark = (icon) => ({ name: "x", url: "http://x/", icon });

describe("loadBookmarkIcons", () => {
  it("serves PNG and JPEG icons under numbered paths with their real type", () => {
    const icons = loadBookmarkIcons([mark("ha.png"), { name: "no icon", url: "http://y/" }, mark("mealie.jpg")], dir);
    assert.deepEqual([...icons.keys()], ["/bookmark-icons/0", "/bookmark-icons/2"]);
    assert.equal(icons.get("/bookmark-icons/0").type, "image/png");
    assert.equal(icons.get("/bookmark-icons/2").type, "image/jpeg");
  });

  it("refuses missing, oversized and disguised files", () => {
    assert.throws(() => loadBookmarkIcons([mark("missing.png")], dir), /not found/);
    assert.throws(() => loadBookmarkIcons([mark("huge.png")], dir), /larger than/);
    assert.throws(() => loadBookmarkIcons([mark("fake.png")], dir), /not a PNG or JPEG/);
  });
});
