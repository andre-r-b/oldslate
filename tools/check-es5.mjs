// Checks that public/app.js stays within what Safari 9 (iOS 9.3.5) runs:
// it must parse, and it must not use ES2015+ syntax or APIs Safari 9 lacks.
// Comments are ignored, so the file may name the forbidden features.
//   node tools/check-es5.mjs [file]
import { readFileSync } from "node:fs";
import vm from "node:vm";

const file = process.argv[2] || new URL("../public/app.js", import.meta.url).pathname;
const source = readFileSync(file, "utf8");

try {
  new vm.Script(source, { filename: file });
} catch (err) {
  console.error(`${file} does not parse: ${err.message}`);
  process.exit(1);
}

const FORBIDDEN = [
  [/\b(let|const)\s/, "let/const"],
  [/\bclass\s+[A-Za-z_$]/, "class"],
  [/=>/, "arrow function"],
  [/`/, "template string"],
  [/\.includes\(/, ".includes()"],
  [/\bfetch\(/, "fetch()"],
  [/\bPromise\b/, "Promise"],
  [/\basync\s|\bawait\s/, "async/await"],
  [/\.toggle\([^,)]+,/, "classList.toggle(name, force)"],
  [/\.\.\.[A-Za-z_$[]/, "spread/rest"],
];

// Blank out comments but keep line numbers. Simple on purpose: app.js has no
// "/*" or "//" inside string literals except after "http:" and "https:".
const code = source
  .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "))
  .replace(/(^|[^:\\])\/\/.*$/gm, "$1");

const problems = [];
code.split("\n").forEach((line, i) => {
  for (const [pattern, name] of FORBIDDEN) {
    if (pattern.test(line)) problems.push(`${file}:${i + 1}: ${name}: ${source.split("\n")[i].trim()}`);
  }
});

if (problems.length) {
  console.error(`Not ES5 (Safari 9):\n${problems.join("\n")}`);
  process.exit(1);
}
console.log(`${file}: ES5 ok`);
