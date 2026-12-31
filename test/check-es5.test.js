import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(os.tmpdir(), "oldslate-es5-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const tool = new URL("../tools/check-es5.mjs", import.meta.url).pathname;

let n = 0;
function check(source) {
  const file = path.join(dir, `case${n++}.js`);
  writeFileSync(file, source);
  return spawnSync(process.execPath, [tool, file], { encoding: "utf8" }).status;
}

describe("check-es5", () => {
  it("accepts ES5, including names of forbidden features in comments and strings", () => {
    assert.equal(check([
      "var keys = Object.keys({ a: 1 }); // new Map() and .find( are fine in a comment",
      "for (var i = 0; i < keys.length; i++) { keys[i].indexOf('x'); }",
      "var msg = 'Invalid URL';",
      "",
    ].join("\n")), 0);
  });

  for (const [name, line] of [
    ["let", "let a = 1;"],
    ["arrow function", "var f = function () {}; [].map(x => x);"],
    ["template string", "var s = `a`;"],
    ["startsWith", "'ab'.startsWith('a');"],
    ["padStart", "'1'.padStart(2, '0');"],
    ["Array.find", "[1].find(function (x) { return x; });"],
    ["Array.from", "Array.from('ab');"],
    ["Object.assign", "Object.assign({}, {});"],
    ["Number.isFinite", "Number.isFinite(1);"],
    ["Map", "var m = new Map();"],
    ["URLSearchParams", "var q = new URLSearchParams('a=1');"],
    ["Symbol", "var it = Symbol.iterator;"],
    ["for...of", "for (var x of [1]) {}"],
    ["fetch", "fetch('/api');"],
  ]) {
    it(`rejects ${name}`, () => assert.equal(check(line + "\n"), 1));
  }
});
