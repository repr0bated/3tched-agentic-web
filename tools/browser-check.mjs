// Opens an identity site in headless Chromium and checks that the agent runtime boots.
// Usage: node browser-check.mjs <site URL>
// Needs: npm i playwright && npx playwright install chromium (one time).
// Passes when the assistant status shows the runtime booted (it either asks for a key,
// which needs no key from you, or says it is connected) and the page logged no errors.
import { chromium } from "playwright";

const url = process.argv[2];
if (!url) {
  console.error("Usage: node browser-check.mjs <site URL>");
  process.exit(2);
}
const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error") {
    errors.push(`console: ${message.text()}`);
  }
});
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForFunction(() => {
  const text = document.querySelector("#assistant-status")?.textContent || "";
  return !text.startsWith("Connecting the assistant");
}, null, { timeout: 30000 }).catch(() => {});
const status = (await page.textContent("#assistant-status")) || "";
const card = (await page.textContent("#identity-card")) || "";
const booted = /needs your AI provider key|connected to this page/.test(status);
console.log(JSON.stringify({ url, booted, status, card, errors, browser: browser.version() }, null, 2));
await browser.close();
process.exit(booted && errors.length === 0 ? 0 : 1);
