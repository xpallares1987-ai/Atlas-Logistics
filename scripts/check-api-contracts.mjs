#!/usr/bin/env node

/**
 * @file check-api-contracts.mjs
 * @description Atlas Logistics - Frontend/Backend API contract check.
 * @module @atlas/scripts/check-api-contracts
 * @see scripts/dump-api-routes.ts
 *
 * Every `/api/...` URL literal in the frontend packages must match a route the
 * Fastify backend really registers, with the same HTTP method. The backend
 * table is read at runtime (scripts/dump-api-routes.ts boots the app in test
 * mode and records every route through the `onRoute` hook), so prefixes from
 * nested `register()` calls are always right.
 *
 * Frontend calls are found statically: string and template literals that
 * start with `/api/`. `${...}` placeholders become path parameters and the
 * query string is ignored. When the literal is passed straight to fetch(),
 * authFetch(), window.open() or an href, its method is checked too (from the
 * `method: "..."` option, GET when there is none); anywhere else only the path
 * is checked. A line or the line above it carrying `api-contract-ignore` is
 * skipped.
 *
 * Usage:
 *   node scripts/check-api-contracts.mjs                 # exit 1 on any mismatch
 *   node scripts/check-api-contracts.mjs --warn          # report only, always exit 0
 *   node scripts/check-api-contracts.mjs --json          # machine-readable report
 *   node scripts/check-api-contracts.mjs --routes <file> # use a saved route table
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];

const FRONTEND_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx"]);
const SKIPPED_SEGMENTS = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
  "__tests__",
  "__mocks__",
  "e2e",
]);
const TEST_FILE = /\.(test|spec|stories)\.[jt]sx?$/;

/** How far after a URL literal to look for its `method:` option. */
const METHOD_WINDOW = 600;

/**
 * A literal passed straight to one of these is a request whose method we can
 * read (`method:` option, GET when absent). Any other literal (a variable,
 * resolveApiUrl(), a WebSocket URL, a concatenation) is checked by path only.
 */
const DIRECT_REQUEST =
  /(?:\b(?:fetch|authFetch|window\.open)\s*\(\s*|\bhref\s*=\s*\{?\s*)$/;

/**
 * Normalizes a URL as written in code to a comparable path: drops the query
 * string, the hash and a trailing slash, and turns every segment that holds a
 * `${...}` placeholder or a `:param` into `:param`.
 */
export function normalizePath(raw) {
  let url = String(raw).split(/[?#]/)[0];
  if (url.length > 1 && url.endsWith("/")) url = url.slice(0, -1);
  return url
    .split("/")
    .map((seg) => (seg.includes("${") || seg.startsWith(":") ? ":param" : seg))
    .join("/");
}

function lineOf(source, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (source.charCodeAt(i) === 10) line += 1;
  return line;
}

/**
 * Finds `/api/` URL literals in one source file.
 * @returns {Array<{file: string, line: number, method: string|null, path: string, raw: string}>}
 */
export function extractApiCalls(source, file = "<memory>") {
  const calls = [];
  const literal = /(["'`])(\/api\/(?:(?!\1)[^\n\\]|\\.)*)\1/g;
  const lines = source.split(/\r?\n/);
  const found = [];
  let m;
  while ((m = literal.exec(source)) !== null) {
    if (m[1] !== "`" && m[2].includes("${")) continue;
    found.push({ index: m.index, end: literal.lastIndex, raw: m[2] });
  }

  found.forEach((hit, i) => {
    const line = lineOf(source, hit.index);
    const here = lines[line - 1] ?? "";
    const above = lines[line - 2] ?? "";
    if (/api-contract-ignore/.test(here) || /api-contract-ignore/.test(above)) {
      return;
    }
    // A URL built by concatenation ("/api/x/" + id) cannot be resolved statically.
    const after = source.slice(hit.end, hit.end + 3);
    if (/^\s*\+/.test(after)) return;

    const callPath = normalizePath(hit.raw);
    // "/api/" alone is a prefix test (url.includes("/api/")), not a call.
    if (callPath === "/api") return;

    const before = source.slice(Math.max(0, hit.index - 40), hit.index);
    const directRequest = DIRECT_REQUEST.test(before);
    let method = null;
    if (directRequest) {
      // The options object follows the URL argument of the same call.
      const stop = Math.min(
        hit.end + METHOD_WINDOW,
        found[i + 1]?.index ?? Number.POSITIVE_INFINITY,
      );
      const windowText = source.slice(hit.end, stop);
      const methodMatch = windowText.match(
        /method\s*:\s*["'`]([A-Za-z]+)["'`]/,
      );
      if (methodMatch) method = methodMatch[1].toUpperCase();
      else if (!/method\s*:/.test(windowText)) method = "GET";
    }

    calls.push({
      file,
      line,
      method,
      path: callPath,
      raw: hit.raw,
    });
  });
  return calls;
}

/** Lists frontend source files under packages/<pkg>/src, tests excluded. */
export function listFrontendFiles(rootDir = REPO_ROOT) {
  const files = [];
  const packagesDir = path.join(rootDir, "packages");
  if (!fs.existsSync(packagesDir)) return files;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIPPED_SEGMENTS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (
        FRONTEND_EXTENSIONS.has(path.extname(entry.name)) &&
        !entry.name.endsWith(".d.ts") &&
        !TEST_FILE.test(entry.name)
      ) {
        files.push(path.relative(rootDir, full).split(path.sep).join("/"));
      }
    }
  };
  for (const pkg of fs.readdirSync(packagesDir, { withFileTypes: true })) {
    const src = path.join(packagesDir, pkg.name, "src");
    if (pkg.isDirectory() && fs.existsSync(src)) walk(src);
  }
  return files.sort();
}

function segmentsMatch(callPath, routeUrl) {
  const a = callPath.split("/");
  const b = routeUrl.split("/");
  if (b[b.length - 1] === "*") {
    if (a.length < b.length - 1) return false;
  } else if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < b.length; i += 1) {
    if (b[i] === "*") return true;
    if (a[i] === b[i] || a[i] === ":param" || b[i].startsWith(":")) continue;
    return false;
  }
  return true;
}

/**
 * Compares frontend calls with the backend route table.
 * @returns {{ checked: number, mismatches: Array<{file: string, line: number, method: string|null, path: string, kind: "unknown-path"|"method-not-allowed", allowed: string[]}> }}
 */
export function compareContracts(calls, routes) {
  const apiRoutes = routes
    .filter((r) => r.url.startsWith("/api"))
    .map((r) => ({
      method: r.method.toUpperCase(),
      url: normalizePath(r.url),
    }));
  const mismatches = [];
  for (const call of calls) {
    const candidates = apiRoutes.filter((r) => segmentsMatch(call.path, r.url));
    const allowed = [...new Set(candidates.map((r) => r.method))]
      .filter((m) => HTTP_METHODS.includes(m))
      .sort();
    if (candidates.length === 0) {
      mismatches.push({ ...call, kind: "unknown-path", allowed });
    } else if (call.method && !allowed.includes(call.method)) {
      mismatches.push({ ...call, kind: "method-not-allowed", allowed });
    }
  }
  return { checked: calls.length, mismatches };
}

/** Boots the backend once (scripts/dump-api-routes.ts) and returns its route table. */
export function loadBackendRoutes(rootDir = REPO_ROOT) {
  const out = execFileSync(
    process.execPath,
    ["--import", "tsx", path.join(rootDir, "scripts", "dump-api-routes.ts")],
    {
      cwd: rootDir,
      encoding: "utf-8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const jsonLine = out
    .trim()
    .split(/\r?\n/)
    .reverse()
    .find((l) => l.startsWith("["));
  if (!jsonLine) throw new Error("dump-api-routes.ts printed no route table");
  return JSON.parse(jsonLine);
}

export function checkApiContracts({
  rootDir = REPO_ROOT,
  routes = loadBackendRoutes(rootDir),
  files = listFrontendFiles(rootDir),
} = {}) {
  const calls = files.flatMap((rel) =>
    extractApiCalls(fs.readFileSync(path.join(rootDir, rel), "utf-8"), rel),
  );
  return { ...compareContracts(calls, routes), routeCount: routes.length };
}

// CLI Execution
const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const args = process.argv.slice(2);
  const warnOnly = args.includes("--warn");
  const asJson = args.includes("--json");
  const routesIdx = args.indexOf("--routes");
  const routes =
    routesIdx >= 0
      ? JSON.parse(fs.readFileSync(path.resolve(args[routesIdx + 1]), "utf-8"))
      : undefined;

  const result = checkApiContracts(routes ? { routes } : {});

  if (asJson) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    console.log(
      `API contract check: ${result.checked} frontend /api call(s) against ${result.routeCount} backend route(s).`,
    );
    for (const m of result.mismatches) {
      const what =
        m.kind === "unknown-path"
          ? `${m.method ?? "ANY"} ${m.path}: no backend route`
          : `${m.method} ${m.path}: backend allows ${m.allowed.join(", ")}`;
      console.log(`  ${m.file}:${m.line}  ${what}`);
      if (process.env.GITHUB_ACTIONS === "true") {
        console.log(
          `::warning file=${m.file},line=${m.line},title=API contract::${what}`,
        );
      }
    }
    console.log(
      result.mismatches.length === 0
        ? "OK: every frontend /api call matches a backend route and method."
        : `${result.mismatches.length} mismatch(es).${warnOnly ? " (--warn: not failing)" : ""}`,
    );
  }
  process.exit(result.mismatches.length > 0 && !warnOnly ? 1 : 0);
}
