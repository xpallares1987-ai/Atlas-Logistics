/**
 * Atlas Logistics — Wiki Synchronization Tool
 *
 * Synchronizes curated, high-value documentation from the canonical `docs/`
 * directory to the GitHub Wiki repository (`Atlas-Logistics.wiki`).
 *
 * Publishes every ADR in `docs/adr/` as an `ADR-<file stem>` wiki page,
 * regenerates `ADR-Index.md` from them, rewrites links between ADRs to wiki
 * page names, and refreshes the ADR range shown on `Home.md` and `_Sidebar.md`.
 *
 * Usage:
 *   node scripts/sync-wiki.mjs [--push] [--dry-run]
 */

import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import {
  collectAdrs,
  findDuplicateNumbers,
  renderAdrIndex,
  wikiPageName,
} from "./build-adr-index.mjs";

const args = process.argv.slice(2);
const isDryRun = args.includes("--dry-run");
const shouldPush = args.includes("--push");

// 1. Resolve Wiki Target Directory
const rootDir = process.cwd();
const defaultWikiDir = path.resolve(rootDir, "..", "Atlas-Logistics.wiki");
const wikiDir = process.env.WIKI_DIR
  ? path.resolve(process.env.WIKI_DIR)
  : defaultWikiDir;

console.log("📚 [Wiki Sync] Starting synchronization...");
console.log(`   Source docs: ${path.resolve(rootDir, "docs")}`);
console.log(`   Target wiki: ${wikiDir}`);

if (!fs.existsSync(wikiDir)) {
  console.error(
    `❌ [Wiki Sync] Target wiki directory not found at: ${wikiDir}`,
  );
  console.error(
    "   Please clone it first via: git clone https://github.com/xpallares1987-ai/Atlas-Logistics.wiki.git",
  );
  process.exit(1);
}

// 2. Curated Mapping of Canonical Docs to Wiki Pages
const syncMappings = [
  // Setup & Tutorials
  {
    source: "docs/setup-guides/development-guide.md",
    target: "Development-Guide.md",
    title: "Local Development Guide",
  },
  // Architecture & Overview
  {
    source: "docs/architecture/SCM_PLATFORM_ARCHITECTURE.md",
    target: "Architecture-Overview.md",
    title: "Architecture Overview",
  },
  // Operational Runbooks
  {
    source: "docs/setup-guides/docker-setup.md",
    target: "Docker-Setup.md",
    title: "Docker Setup & Infrastructure",
  },
  {
    source: "docs/setup-guides/troubleshooting-maintenance.md",
    target: "Troubleshooting-Maintenance.md",
    title: "Troubleshooting & Maintenance",
  },
];

// Every ADR is published, so the index and cross-links never point at a missing page.
const adrDir = path.resolve(rootDir, "docs", "adr");
const adrs = collectAdrs(adrDir);
for (const adr of adrs) {
  syncMappings.push({
    source: `docs/adr/${adr.fileName}`,
    target: `${adr.page}.md`,
    title: `ADR-${adr.number}: ${adr.title}`,
  });
}

const duplicates = findDuplicateNumbers(adrs);
if (duplicates.length > 0) {
  console.warn(
    `::warning title=Duplicate ADR numbers::More than one ADR uses number ${duplicates.join(", ")}`,
  );
}

/** Rewrites links to ADR files (`0001-x.md`, `./0001-x.md`, `../adr/0001-x.md`, `adr/0001-x.md`) to wiki page names. */
function rewriteAdrLinks(content) {
  return content.replace(
    /\]\((?:\.\/)?(?:(?:\.\.\/)*(?:docs\/)?adr\/)?(\d{4}-[^)#\s/]+\.md)(#[^)\s]*)?\)/g,
    (_match, fileName, anchor = "") => `](${wikiPageName(fileName)}${anchor})`,
  );
}

// 3. Process & Copy Mappings
let syncedCount = 0;

for (const mapping of syncMappings) {
  const fullSourcePath = path.resolve(rootDir, mapping.source);
  const fullTargetPath = path.resolve(wikiDir, mapping.target);

  if (!fs.existsSync(fullSourcePath)) {
    console.warn(
      `⚠️ [Wiki Sync] Source not found, skipping: ${mapping.source}`,
    );
    continue;
  }

  let content = fs.readFileSync(fullSourcePath, "utf-8");

  // Transform links between ADRs into GitHub Wiki page names
  content = rewriteAdrLinks(content);

  if (isDryRun) {
    console.log(
      `🔍 [Dry Run] Would sync: ${mapping.source} ➔ ${mapping.target}`,
    );
  } else {
    fs.writeFileSync(fullTargetPath, content, "utf-8");
    console.log(`✓ Synced: ${mapping.target}`);
  }
  syncedCount++;
}

console.log(
  `\n🎉 [Wiki Sync] Successfully synced ${syncedCount} documentation pages.`,
);

// 4. Regenerate the ADR index and the ADR range on the hand-written navigation pages
const first = adrs[0]?.number;
const last = adrs.at(-1)?.number;
const navigationUpdates = [
  { file: "ADR-Index.md", update: () => renderAdrIndex(adrs) },
  {
    file: "_Sidebar.md",
    update: (text) =>
      text.replace(
        /\[\[ADR Index[^|\]]*\|ADR-Index\]\]/,
        `[[ADR Index (${first}–${last})|ADR-Index]]`,
      ),
  },
  {
    file: "Home.md",
    update: (text) =>
      text.replace(
        /Full register of all \d+ Architectural Decision Records/,
        `Full register of all ${adrs.length} Architectural Decision Records`,
      ),
  },
];

for (const { file, update } of navigationUpdates) {
  const target = path.resolve(wikiDir, file);
  const exists = fs.existsSync(target);
  if (!exists && file !== "ADR-Index.md") continue;
  const before = exists ? fs.readFileSync(target, "utf-8") : "";
  const after = update(before);
  if (after === before) continue;
  if (isDryRun) {
    console.log(`🔍 [Dry Run] Would update: ${file}`);
  } else {
    fs.writeFileSync(target, after, "utf-8");
    console.log(`✓ Updated: ${file}`);
  }
}
console.log(
  `📋 [Wiki Sync] ADR index lists ${adrs.length} records (${first}–${last}).`,
);

// 5. Git Push if Requested
if (shouldPush && !isDryRun) {
  try {
    console.log(
      "\n🚀 [Wiki Sync] Staging, committing and pushing to Wiki repository...",
    );
    execSync("git add -A", { cwd: wikiDir, stdio: "inherit" });
    const diff = execSync("git diff --staged", { cwd: wikiDir }).toString();
    if (!diff.trim()) {
      console.log(
        "✨ [Wiki Sync] No changes detected in wiki repository. Already up to date.",
      );
    } else {
      execSync('git commit -m "docs(wiki): automated sync from docs/"', {
        cwd: wikiDir,
        stdio: "inherit",
      });
      execSync("git push origin master", { cwd: wikiDir, stdio: "inherit" });
      console.log(
        "✅ [Wiki Sync] Pushed to remote wiki repository successfully.",
      );
    }
  } catch (err) {
    console.error(
      "❌ [Wiki Sync] Failed to push to wiki git remote:",
      err.message,
    );
  }
}
