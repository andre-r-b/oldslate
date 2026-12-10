// Renders the home-screen icons with the browser we already ship.
// Run: npm run icons
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");
const SIZES = [76, 152, 180];

// A tablet outline with a "screen" of stacked lines: an old slate, still showing pages.
const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" fill="#161b22"/>
  <rect x="22" y="14" width="56" height="72" rx="7" fill="none" stroke="#e6edf3" stroke-width="4"/>
  <rect x="30" y="24" width="40" height="7" rx="2" fill="#2ea043"/>
  <rect x="30" y="37" width="40" height="5" rx="2" fill="#8b949e"/>
  <rect x="30" y="47" width="32" height="5" rx="2" fill="#8b949e"/>
  <rect x="30" y="57" width="36" height="5" rx="2" fill="#8b949e"/>
  <circle cx="50" cy="77" r="3" fill="#e6edf3"/>
</svg>`;

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch();
for (const size of SIZES) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: path.join(OUT, `icon-${size}.png`) });
  await page.close();
}
await browser.close();
console.log(`wrote ${SIZES.length} icons to ${OUT}`);
