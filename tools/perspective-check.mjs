// Opens the perspective check page in headless Chromium and prints what it found.
// Usage: node perspective-check.mjs <page URL>   e.g. https://127.0.0.1:8443/assets/perspective-check/index.html
// Needs: npm i playwright && npx playwright install chromium (one time).
// The door's certificate is the container's own, so this run accepts it.
import { chromium } from "playwright";

const url = process.argv[2];
if (!url) {
  console.error("Usage: node perspective-check.mjs <page URL>");
  process.exit(2);
}
const browser = await chromium.launch();
const page = await browser.newPage({ ignoreHTTPSErrors: true });
const errors = [];
page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
await page.goto(url, { waitUntil: "load" });
await page.waitForFunction(() => document.querySelector("#result")?.dataset.status !== "running", null, { timeout: 30000 }).catch(() => {});
const status = await page.getAttribute("#result", "data-status");
const report = (await page.textContent("#report")) || "{}";
console.log(JSON.stringify({ url, status, browser: browser.version(), errors, report: JSON.parse(report || "{}") }, null, 2));
await browser.close();
process.exit(status === "pass" && errors.length === 0 ? 0 : 1);
