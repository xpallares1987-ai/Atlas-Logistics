#!/usr/bin/env node

/**
 * Atlas Logistics — ADR Index Generator
 *
 * Builds the wiki `ADR-Index.md` page from every Architectural Decision Record
 * in `docs/adr/`. The index is regenerated on each wiki sync so it always lists
 * every ADR that exists in the repository, never a hand-maintained subset.
 *
 * Usage:
 *   node scripts/build-adr-index.mjs            # print the index to stdout
 *   node scripts/build-adr-index.mjs <outFile>  # write the index to a file
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ADR_FILE_PATTERN = /^(\d{4})-(.+)\.md$/;
const ISO_DATE_PATTERN = /\d{4}-\d{2}-\d{2}/;

/**
 * Wiki page names that predate the generator and are linked from the
 * hand-written Home and sidebar pages. Every other ADR uses `ADR-<file stem>`.
 */
export const WIKI_PAGE_OVERRIDES = {
  "0021-external-data-governance-and-licensing.md":
    "ADR-0021-External-Data-Governance-and-Licensing",
};

export function wikiPageName(fileName) {
  return (
    WIKI_PAGE_OVERRIDES[fileName] ?? `ADR-${fileName.replace(/\.md$/, "")}`
  );
}

function cleanValue(value) {
  return value
    .replace(/\*\*/g, "")
    .replace(/^[:\s]+/, "")
    .trim();
}

/**
 * Reads a metadata field that ADRs write in one of three shapes:
 *   - **Status**: Accepted        (bullet list, the template's shape)
 *   Status: Accepted              (bare line)
 *   ## Status \n\n Accepted       (section heading, value on the next line)
 */
export function readField(lines, field) {
  const inline = new RegExp(
    `^\\s*(?:[-*]\\s*)?(?:\\*\\*)?${field}(?:\\*\\*)?\\s*:(?:\\*\\*)?\\s*(.+)$`,
    "i",
  );
  const heading = new RegExp(`^#{2,4}\\s*${field}\\s*$`, "i");

  for (let i = 0; i < lines.length; i++) {
    const inlineMatch = lines[i].match(inline);
    if (inlineMatch) return cleanValue(inlineMatch[1]);

    if (heading.test(lines[i])) {
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j].trim();
        if (!next) continue;
        if (next.startsWith("#")) break;
        return cleanValue(next);
      }
    }
  }
  return null;
}

export function parseTitle(lines) {
  const heading = lines.find((line) => /^#\s+/.test(line));
  if (!heading) return null;
  return heading
    .replace(/^#\s+/, "")
    .replace(/^ADR[\s-]*/i, "")
    .replace(/^\d{4}\s*[.:\-–—]?\s*/, "")
    .trim();
}

/** Parses one ADR file's content into the row the index shows. */
export function parseAdr(fileName, content) {
  const match = fileName.match(ADR_FILE_PATTERN);
  if (!match) return null;

  const lines = content.split(/\r?\n/);
  const status = readField(lines, "Status");
  const dateValue = readField(lines, "Date");
  const date = dateValue?.match(ISO_DATE_PATTERN)?.[0] ?? null;

  return {
    number: match[1],
    fileName,
    page: wikiPageName(fileName),
    title: parseTitle(lines) ?? match[2].replace(/-/g, " "),
    status: status ?? "Unknown",
    date,
  };
}

/**
 * Date the file was first committed, for ADRs that do not state a date.
 * Returns null outside a git checkout or for a file git does not track yet.
 */
export function gitAddedDate(filePath) {
  try {
    const out = execFileSync(
      "git",
      [
        "log",
        "--diff-filter=A",
        "--follow",
        "--format=%as",
        "--",
        path.basename(filePath),
      ],
      {
        cwd: path.dirname(filePath),
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    return out.trim().split("\n").at(-1)?.match(ISO_DATE_PATTERN)?.[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Reads every `NNNN-*.md` ADR in a directory, sorted by number then file name.
 * An ADR with no stated date falls back to `resolveDate` (git history by
 * default) and is flagged `dateInferred`.
 */
export function collectAdrs(adrDir, { resolveDate = gitAddedDate } = {}) {
  return fs
    .readdirSync(adrDir)
    .filter((name) => ADR_FILE_PATTERN.test(name))
    .sort()
    .map((name) => {
      const filePath = path.join(adrDir, name);
      const adr = parseAdr(name, fs.readFileSync(filePath, "utf-8"));
      if (adr && !adr.date) {
        const inferred = resolveDate(filePath);
        if (inferred)
          Object.assign(adr, { date: inferred, dateInferred: true });
      }
      return adr;
    })
    .filter(Boolean);
}

/** Returns the ADR numbers used by more than one file. */
export function findDuplicateNumbers(adrs) {
  const seen = new Map();
  for (const adr of adrs) seen.set(adr.number, (seen.get(adr.number) ?? 0) + 1);
  return [...seen].filter(([, count]) => count > 1).map(([number]) => number);
}

function formatDate(adr) {
  if (!adr.date) return "—";
  return adr.dateInferred ? `${adr.date} †` : adr.date;
}

function cell(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
}

/** Renders the full `ADR-Index.md` wiki page. */
export function renderAdrIndex(adrs) {
  const first = adrs[0]?.number ?? "0000";
  const last = adrs.at(-1)?.number ?? "0000";
  const duplicates = findDuplicateNumbers(adrs);

  const statusCounts = new Map();
  for (const adr of adrs) {
    const key = adr.status.split(/[\s(]/)[0] || adr.status;
    statusCounts.set(key, (statusCounts.get(key) ?? 0) + 1);
  }
  const summary = [...statusCounts]
    .map(([status, count]) => `${count} ${status}`)
    .join(", ");

  const rows = adrs.map(
    (adr) =>
      `| [**${adr.number}**](${adr.page}) | ${cell(adr.title)} | ${cell(adr.status)} | ${formatDate(adr)} |`,
  );
  const anyInferred = adrs.some((adr) => adr.dateInferred);

  const out = [
    "# 📋 Architectural Decision Records (ADR) Index",
    "",
    "Atlas Logistics uses Architectural Decision Records (ADRs) to document significant technical, architectural, and design choices.",
    "",
    "> [!NOTE]",
    "> This page is generated from `docs/adr/` by `scripts/build-adr-index.mjs` on every wiki sync. Edit the ADR files in the repository, not this page.",
    "",
    "---",
    "",
    `## Complete ADR Register (${first} — ${last})`,
    "",
    `${adrs.length} records: ${summary}.`,
    "",
  ];

  if (duplicates.length > 0) {
    out.push(
      "> [!WARNING]",
      `> More than one ADR uses the number ${duplicates.join(", ")}. Renumber the newer record.`,
      "",
    );
  }

  out.push(
    "| ADR | Title | Status | Date |",
    "| :--- | :--- | :--- | :--- |",
    ...rows,
    "",
  );
  if (anyInferred) {
    out.push(
      "† The ADR states no date; this is the date it was first committed.",
      "",
    );
  }
  return out.join("\n");
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const rootDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
  );
  const adrs = collectAdrs(path.join(rootDir, "docs", "adr"));
  const page = renderAdrIndex(adrs);
  const outFile = process.argv[2];
  if (outFile) {
    fs.writeFileSync(path.resolve(outFile), page, "utf-8");
    console.log(`✓ Wrote ADR index with ${adrs.length} records to ${outFile}`);
  } else {
    process.stdout.write(page);
  }
}
