/**
 * @file driver.mjs
 * @description Agent driver for the Atlas-Logistics web app: health-checks the
 * Fastify backend, drives the Vite SPA with Playwright (Chromium headless) and
 * writes screenshots. Optional login via ATLAS_DRIVER_EMAIL/ATLAS_DRIVER_PASSWORD.
 * @module .claude/skills/run-atlas-logistics/driver
 * @see {@link ./SKILL.md}
 *
 * Usage (from repo root):
 *   node .claude/skills/run-atlas-logistics/driver.mjs [route ...]
 * Env:
 *   ATLAS_WEB_URL      SPA base (default http://127.0.0.1:3100)
 *   ATLAS_API_URL      backend base (default http://127.0.0.1:3001)
 *   ATLAS_SHOT_DIR     screenshot dir (default .claude/skills/run-atlas-logistics/shots)
 *   ATLAS_DRIVER_EMAIL / ATLAS_DRIVER_PASSWORD  test credentials (never commit them)
 */
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import path from "node:path";

const require = createRequire(path.resolve("package.json"));
// The root workspace depends on @playwright/test (not the bare "playwright" package).
const { chromium } = require("@playwright/test");

const WEB = process.env.ATLAS_WEB_URL || "http://127.0.0.1:3100";
const API = process.env.ATLAS_API_URL || "http://127.0.0.1:3001";
const SHOTS = path.resolve(
  process.env.ATLAS_SHOT_DIR || ".claude/skills/run-atlas-logistics/shots",
);
// Routes are passed WITHOUT a leading slash (e.g. "dashboard"): Git Bash/MSYS
// rewrites "/dashboard" into "C:/Program Files/Git/dashboard".
const routes = process.argv
  .slice(2)
  .map((r) => `/${r.replace(/^.*\/Git\//, "").replace(/^\/+/, "")}`);

mkdirSync(SHOTS, { recursive: true });

const health = await fetch(`${API}/api/health`).then((r) => r.json());
console.log(`[api] ${API}/api/health -> ${health.status}`);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleErrors = [];
page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));

const shot = async (name) => {
  const file = path.join(SHOTS, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  console.log(`[shot] ${file}  url=${page.url()}`);
};

await page.goto(`${WEB}/login`, { waitUntil: "networkidle" });
await page.waitForSelector('input[type="email"]', { timeout: 30000 });
await shot("01-login");

const email = process.env.ATLAS_DRIVER_EMAIL;
const password = process.env.ATLAS_DRIVER_PASSWORD;
if (email && password) {
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.endsWith("/login"), {
    timeout: 30000,
  });
  await page.waitForLoadState("networkidle");
  await shot("02-after-login");
} else {
  // Real interaction without real credentials: a login with a non-existent
  // user must keep us on /login and render the backend error banner.
  console.log("[auth] no ATLAS_DRIVER_EMAIL/PASSWORD -> negative login probe");
  await page.fill('input[type="email"]', "driver-probe@nonexistent.test");
  await page.fill('input[type="password"]', "not-a-real-password");
  const resp = page.waitForResponse((r) => r.url().includes("/api/auth/login"));
  await page.click('button[type="submit"]');
  const r = await resp;
  await page.waitForTimeout(800);
  console.log(`[auth] POST /api/auth/login -> ${r.status()} url=${page.url()}`);
  await shot("02-login-rejected");
}

for (const [i, route] of routes.entries()) {
  await page.goto(`${WEB}${route}`, { waitUntil: "networkidle" });
  await shot(`r${i + 1}-${route.replace(/[^a-z0-9]+/gi, "_") || "root"}`);
}

console.log(`[console] ${consoleErrors.length} error(s)`);
for (const e of consoleErrors.slice(0, 10)) console.log(`  - ${e.slice(0, 200)}`);
await browser.close();
