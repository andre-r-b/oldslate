import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError, MAX_TEXT, parseInput } from "../src/input.js";
import { isDeviceId, parseViewport } from "../src/sessions.js";

describe("parseInput", () => {
  it("accepts taps inside the frame", () => {
    assert.deepEqual(parseInput({ type: "tap", x: 0.5, y: 1 }), { type: "tap", x: 0.5, y: 1 });
  });

  it("rejects coordinates outside 0..1 or missing", () => {
    assert.throws(() => parseInput({ type: "tap", x: 2, y: 0.5 }), InputError);
    assert.throws(() => parseInput({ type: "tap", y: 0.5 }), InputError);
    assert.throws(() => parseInput({ type: "tap", x: "NaN", y: 0.5 }), InputError);
  });

  it("clamps scroll deltas", () => {
    const cmd = parseInput({ type: "scroll", x: 0.5, y: 0.5, dx: -1e9, dy: 12.6 });
    assert.equal(cmd.dx, -5000);
    assert.equal(cmd.dy, 13);
  });

  it("bounds live-typing edits", () => {
    assert.deepEqual(parseInput({ type: "edit", text: "pässwort" }), { type: "edit", back: 0, text: "pässwort" });
    assert.deepEqual(parseInput({ type: "edit", back: 2, text: "r" }), { type: "edit", back: 2, text: "r" });
    assert.deepEqual(parseInput({ type: "edit", back: 3 }), { type: "edit", back: 3, text: "" });
    assert.throws(() => parseInput({ type: "edit", text: "x".repeat(MAX_TEXT + 1) }), InputError);
    assert.throws(() => parseInput({ type: "edit", back: MAX_TEXT + 1 }), InputError);
    assert.throws(() => parseInput({ type: "edit", back: -1 }), InputError);
    assert.throws(() => parseInput({ type: "edit", back: 1.5 }), InputError);
    assert.throws(() => parseInput({ type: "edit", text: 42 }), InputError);
    assert.throws(() => parseInput({ type: "edit" }), InputError);
  });

  it("allows only listed keys", () => {
    assert.equal(parseInput({ type: "key", key: "Enter" }).key, "Enter");
    assert.throws(() => parseInput({ type: "key", key: "Control+W" }), InputError);
  });

  it("rejects unknown types", () => {
    assert.throws(() => parseInput({ type: "eval" }), InputError);
    assert.throws(() => parseInput(null), InputError);
  });
});

describe("isDeviceId", () => {
  it("accepts 32 lowercase hex characters only", () => {
    assert.equal(isDeviceId("0123456789abcdef0123456789abcdef"), true);
    assert.equal(isDeviceId("../../etc/passwd"), false);
    assert.equal(isDeviceId("0123456789ABCDEF0123456789ABCDEF"), false);
    assert.equal(isDeviceId(undefined), false);
  });
});

describe("parseViewport", () => {
  it("passes through the size the client shows", () => {
    assert.deepEqual(parseViewport({ width: 768, height: 960, dpr: 1 }), { width: 768, height: 960, dpr: 1 });
  });

  it("maps retina to 2 and everything else to 1", () => {
    assert.equal(parseViewport({ width: 768, height: 960, dpr: 2 }).dpr, 2);
    assert.equal(parseViewport({ width: 768, height: 960, dpr: 3 }).dpr, 2);
    assert.equal(parseViewport({ width: 768, height: 960 }).dpr, 1);
  });

  it("gives retina 1 when MAX_DPR is 1", () => {
    assert.equal(parseViewport({ width: 768, height: 960, dpr: 2 }, 1).dpr, 1);
  });

  it("rejects absurd sizes", () => {
    assert.throws(() => parseViewport({ width: 10, height: 960 }));
    assert.throws(() => parseViewport({ width: 99999, height: 960 }));
    assert.throws(() => parseViewport({}));
  });
});
