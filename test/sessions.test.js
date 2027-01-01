import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SessionManager, formatEvent } from "../src/sessions.js";

// No browser: pages are stubs and saving a session takes a moment, which is
// the window in which parallel opens used to race.
class StubManager extends SessionManager {
  async createPage(s) {
    this.created = (this.created || 0) + 1;
    s.page = { url: () => "", goto: async () => {} };
  }
  async saveState() {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  async teardown(s) {
    s.page = null;
  }
}

const viewport = { width: 768, height: 960, dpr: 1 };
const id = (n) => String(n).repeat(32);

describe("SessionManager.open", () => {
  it("never exceeds MAX_SESSIONS when opens run in parallel during an eviction", async () => {
    const manager = new StubManager({ maxSessions: 2, dataDir: "unused" });
    try {
      await manager.open(id(1), viewport);
      await manager.open(id(2), viewport);
      for (const s of manager.sessions.values()) s.lastSeen = Date.now() - 3 * 60 * 1000;

      const results = await Promise.allSettled([manager.open(id(3), viewport), manager.open(id(4), viewport)]);
      assert.ok(results.some((r) => r.status === "fulfilled"));
      assert.ok(manager.sessions.size <= 2, `${manager.sessions.size} sessions open`);
    } finally {
      await manager.shutdown();
    }
  });

  it("parallel opens for the same device share one session", async () => {
    const manager = new StubManager({ maxSessions: 1, dataDir: "unused" });
    try {
      await manager.open(id(1), viewport);
      manager.sessions.get(id(1)).lastSeen = Date.now() - 3 * 60 * 1000;
      await Promise.all([manager.open(id(2), viewport), manager.open(id(2), viewport)]);
      assert.deepEqual([...manager.sessions.keys()], [id(2)]);
      assert.equal(manager.created, 2, "one page for device 1, one for device 2");
    } finally {
      await manager.shutdown();
    }
  });
});

describe("event log", () => {
  it("formats time, event and key=value, without empty values or spaces", () => {
    const line = formatEvent("page load failed", { device: "ab", host: "", error: "a b" }, new Date("2027-01-01T10:00:00Z"));
    assert.equal(line, "2027-01-01T10:00:00.000Z page load failed device=ab error=a_b");
  });

  it("logs opens, evictions and closes with a short device id and only the host", async () => {
    const lines = [];
    const manager = new StubManager({ maxSessions: 1, dataDir: "unused" }, { log: (line) => lines.push(line) });
    try {
      await manager.open(id(1), viewport, "http://ha.lan:8123/lovelace/0?auth=secret");
      manager.sessions.get(id(1)).lastSeen = Date.now() - 3 * 60 * 1000;
      await manager.open(id(2), viewport);
    } finally {
      await manager.shutdown();
    }
    const events = lines.map((line) => line.replace(/^\S+ /, ""));
    assert.deepEqual(events, [
      "session open device=11111111 size=768x960 dpr=1 host=ha.lan:8123",
      "session close device=11111111 reason=evicted",
      "session open device=22222222 size=768x960 dpr=1",
      "session close device=22222222 reason=shutdown",
    ]);
    assert.ok(!lines.join("\n").includes("secret"));
  });

  it("stays silent without a log function", async () => {
    const manager = new StubManager({ maxSessions: 1, dataDir: "unused" });
    await manager.open(id(1), viewport);
    await manager.shutdown();
  });
});
