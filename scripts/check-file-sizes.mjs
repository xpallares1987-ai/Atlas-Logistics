#!/usr/bin/env node

/**
 * Atlas Logistics - File Size Guardrail (ADR 0020)
 *
 * Enforces the 1,000-line limit on every source file in the repository
 * (TypeScript and JavaScript under src/, packages/, scripts/, tests/ and the
 * root config files). Files that were already over the limit when the check
 * was introduced are listed in scripts/file-size-allowlist.json with their
 * line count at that time. The allowlist is a ratchet:
 *
 *   - a file not on the allowlist fails when it exceeds the limit;
 *   - an allowlisted file fails when it grows past its recorded count;
 *   - an allowlisted file that is back under the limit (or deleted) fails
 *     until its entry is removed, so the allowlist only ever shrinks.
 *
 * Usage:
 *   node scripts/check-file-sizes.mjs            # repository-wide check (CI)
 *   node scripts/check-file-sizes.mjs <dir>      # report-only scan of <dir>
 *
 * Files between warnLines (default 900) and the limit are reported as
 * warnings (GitHub ::warning annotations on CI); they never fail the check.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DEFAULT_MAX_LINES = 1000;

/**
 * Early warning: a file that is not allowlisted and has more than this many
 * lines (but is still within the limit) is reported as a warning, never a
 * failure, so it can be split before it blocks a pull request.
 */
export const DEFAULT_WARN_LINES = 900;

export const SOURCE_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
];

/** Path segments never scanned: build output, vendored and generated code. */
const IGNORED_SEGMENTS = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".turbo",
  ".git",
  "drizzle",
  "docs",
  "playwright-report",
  "test-results",
]);

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const ALLOWLIST_PATH = path.join(
  REPO_ROOT,
  "scripts",
  "file-size-allowlist.json",
);

/** Counts lines the way editors do: a trailing newline does not add a line. */
export function countFileLines(filePath) {
  const content = fs.readFileSync(filePath, "utf-8");
  if (!content) return 0;
  const lines = content.split(/\r?\n/);
  return lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
}

/** Report-only scan of one directory (kept for ad-hoc use and tests). */
export function scanFileSizes({
  targetDir,
  maxLines = DEFAULT_MAX_LINES,
  extensions = [".tsx", ".ts"],
  exclude = ["node_modules", "dist", ".d.ts", "__tests__"],
}) {
  const violations = [];
  let scannedCount = 0;

  function traverse(dir) {
    if (!fs.existsSync(dir)) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);

      if (
        exclude.some((ex) => entry.name.includes(ex) || fullPath.includes(ex))
      ) {
        continue;
      }

      if (entry.isDirectory()) {
        traverse(fullPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name);
        if (extensions.includes(ext)) {
          scannedCount++;
          const lines = countFileLines(fullPath);
          if (lines > maxLines) {
            violations.push({
              file: fullPath,
              fileName: entry.name,
              lines,
              limit: maxLines,
              excess: lines - maxLines,
            });
          }
        }
      }
    }
  }

  traverse(targetDir);

  violations.sort((a, b) => b.lines - a.lines);

  return {
    scannedCount,
    violations,
    passed: violations.length === 0,
  };
}

function isSourceFile(relPath) {
  if (!SOURCE_EXTENSIONS.includes(path.extname(relPath))) return false;
  return !relPath.split("/").some((segment) => IGNORED_SEGMENTS.has(segment));
}

/**
 * Lists repository source files as POSIX paths relative to rootDir. Uses git
 * (tracked plus untracked, not ignored) so local build output never counts;
 * falls back to walking the tree when git is unavailable.
 */
export function listSourceFiles(rootDir) {
  let files;
  try {
    const out = execFileSync(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
      {
        cwd: rootDir,
        encoding: "utf-8",
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    files = out.split("\0").filter(Boolean);
  } catch {
    files = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (IGNORED_SEGMENTS.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile())
          files.push(path.relative(rootDir, full).split(path.sep).join("/"));
      }
    };
    walk(rootDir);
  }
  return [...new Set(files)]
    .filter(isSourceFile)
    .filter((rel) => fs.existsSync(path.join(rootDir, rel)))
    .sort();
}

export function loadAllowlist(allowlistPath = ALLOWLIST_PATH) {
  const raw = JSON.parse(fs.readFileSync(allowlistPath, "utf-8"));
  return {
    maxLines: raw.maxLines ?? DEFAULT_MAX_LINES,
    warnLines: raw.warnLines ?? DEFAULT_WARN_LINES,
    files: raw.files ?? {},
  };
}

/**
 * Checks every source file against the limit and the allowlist ratchet.
 * @returns {{ scannedCount: number, maxLines: number, warnLines: number, problems: Array<{file: string, kind: string, lines: number|null, allowed: number|null, message: string}>, warnings: Array<{file: string, lines: number, message: string}>, allowlisted: Array<{file: string, lines: number, allowed: number}>, passed: boolean }}
 */
export function checkRepositoryFileSizes({
  rootDir = REPO_ROOT,
  allowlist = loadAllowlist(),
  files = listSourceFiles(rootDir),
} = {}) {
  const { maxLines } = allowlist;
  const warnLines = allowlist.warnLines ?? DEFAULT_WARN_LINES;
  const allowed = allowlist.files;
  const problems = [];
  const warnings = [];
  const allowlisted = [];
  const seen = new Set();

  for (const rel of files) {
    seen.add(rel);
    const lines = countFileLines(path.join(rootDir, rel));
    const cap = allowed[rel];

    if (cap === undefined) {
      if (lines > maxLines) {
        problems.push({
          file: rel,
          kind: "over-limit",
          lines,
          allowed: maxLines,
          message: `${lines} lines, limit is ${maxLines}. Split the file (ADR 0020).`,
        });
      } else if (lines > warnLines) {
        warnings.push({
          file: rel,
          lines,
          message: `${lines} lines, ${maxLines - lines} left before the ${maxLines}-line limit. Plan a split (ADR 0020).`,
        });
      }
    } else if (lines <= maxLines) {
      problems.push({
        file: rel,
        kind: "stale-entry",
        lines,
        allowed: cap,
        message: `now ${lines} lines, within the limit. Remove it from scripts/file-size-allowlist.json.`,
      });
    } else if (lines > cap) {
      problems.push({
        file: rel,
        kind: "grew",
        lines,
        allowed: cap,
        message: `${lines} lines, allowlisted at ${cap}. Allowlisted files may not grow; split it instead.`,
      });
    } else {
      allowlisted.push({ file: rel, lines, allowed: cap });
    }
  }

  for (const rel of Object.keys(allowed)) {
    if (!seen.has(rel)) {
      problems.push({
        file: rel,
        kind: "stale-entry",
        lines: null,
        allowed: allowed[rel],
        message:
          "no longer exists. Remove it from scripts/file-size-allowlist.json.",
      });
    }
  }

  problems.sort((a, b) => a.file.localeCompare(b.file));
  allowlisted.sort((a, b) => b.lines - a.lines);
  warnings.sort((a, b) => b.lines - a.lines);

  return {
    scannedCount: files.length,
    maxLines,
    warnLines,
    problems,
    warnings,
    allowlisted,
    passed: problems.length === 0,
  };
}

// CLI Execution
const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  if (process.argv[2]) {
    const targetDir = path.resolve(process.cwd(), process.argv[2]);
    const maxLines = process.env.MAX_LINES
      ? parseInt(process.env.MAX_LINES, 10)
      : DEFAULT_MAX_LINES;
    const result = scanFileSizes({ targetDir, maxLines });
    console.log(
      `File size scan of ${targetDir} (limit ${maxLines} lines): ${result.scannedCount} files.`,
    );
    for (const v of result.violations) console.log(`  ${v.lines}\t${v.file}`);
    process.exit(result.passed || process.env.STRICT_FAIL !== "true" ? 0 : 1);
  }

  const result = checkRepositoryFileSizes();
  console.log(
    `File size guardrail (ADR 0020): ${result.scannedCount} source files, limit ${result.maxLines} lines, ` +
      `${result.allowlisted.length} allowlisted legacy file(s).`,
  );

  if (result.warnings.length > 0) {
    console.log(
      `
${result.warnings.length} file(s) over the ${result.warnLines}-line early warning:`,
    );
    for (const w of result.warnings) {
      console.log(`  ${w.file}: ${w.message}`);
      if (process.env.GITHUB_ACTIONS === "true") {
        console.log(
          `::warning file=${w.file},title=File size early warning::${w.message}`,
        );
      }
    }
  }

  if (result.passed) {
    console.log("OK: no new oversized files and no allowlisted file grew.");
    process.exit(0);
  }

  console.error(`\n${result.problems.length} problem(s):`);
  for (const p of result.problems) console.error(`  ${p.file}: ${p.message}`);
  process.exit(1);
}
