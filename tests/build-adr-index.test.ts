import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  collectAdrs,
  findDuplicateNumbers,
  parseAdr,
  renderAdrIndex,
  wikiPageName,
} from "../scripts/build-adr-index.mjs";

describe("ADR index generator (build-adr-index)", () => {
  it("parses the bullet-list metadata used by the ADR template", () => {
    const adr = parseAdr(
      "0001-standardization-on-pnpm.md",
      "# 0001 Standardization on pnpm\n\n- **Status**: Accepted\n- **Date**: 2026-06-06\n",
    );
    expect(adr).toMatchObject({
      number: "0001",
      title: "Standardization on pnpm",
      status: "Accepted",
      date: "2026-06-06",
      page: "ADR-0001-standardization-on-pnpm",
    });
  });

  it("parses section-heading metadata and strips the ADR prefix from the title", () => {
    const adr = parseAdr(
      "0074-sse-ticket-authentication-contract.md",
      "# ADR 0074: SSE Ticket Authentication Contract\n\n## Status\nAccepted\n\n## Date\n2026-12-01\n\n## Context\nText.\n",
    );
    expect(adr).toMatchObject({
      title: "SSE Ticket Authentication Contract",
      status: "Accepted",
      date: "2026-12-01",
    });
  });

  it("reads a bare `Date:` line and a status section with qualifiers", () => {
    const adr = parseAdr(
      "0007-micro-frontends-for-scale.md",
      "# 0007. Adopting Micro-Frontends\n\nDate: 2026-08-08\n\n## Status\n\nAccepted (Phase 7 / T-85)\n",
    );
    expect(adr).toMatchObject({
      title: "Adopting Micro-Frontends",
      status: "Accepted (Phase 7 / T-85)",
      date: "2026-08-08",
    });
  });

  it("keeps the legacy wiki page name for ADR 0021", () => {
    expect(wikiPageName("0021-external-data-governance-and-licensing.md")).toBe(
      "ADR-0021-External-Data-Governance-and-Licensing",
    );
  });

  it("ignores non-ADR files and falls back to an inferred date", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adr-index-"));
    try {
      fs.writeFileSync(
        path.join(dir, "template.md"),
        "# [ADR Title]\n- **Status**: [Proposed]\n",
      );
      fs.writeFileSync(
        path.join(dir, "0002-b.md"),
        "# ADR 0002: B\n\n## Status\nAccepted\n",
      );
      fs.writeFileSync(
        path.join(dir, "0001-a.md"),
        "# 0001 A\n- **Status**: Accepted\n- **Date**: 2026-01-01\n",
      );

      const adrs = collectAdrs(dir, { resolveDate: () => "2026-02-02" });
      expect(adrs.map((a) => a.number)).toEqual(["0001", "0002"]);
      expect(adrs[0]).toMatchObject({ date: "2026-01-01" });
      expect(adrs[0].dateInferred).toBeUndefined();
      expect(adrs[1]).toMatchObject({ date: "2026-02-02", dateInferred: true });

      const page = renderAdrIndex(adrs);
      expect(page).toContain("## Complete ADR Register (0001 — 0002)");
      expect(page).toContain(
        "| [**0002**](ADR-0002-b) | B | Accepted | 2026-02-02 † |",
      );
      expect(page).toContain("† The ADR states no date");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("escapes backslashes and pipes in table cells", () => {
    const adr = parseAdr(
      "0009-x.md",
      "# ADR 0009: A | B \\ C\n## Status\nAccepted\n",
    );
    expect(renderAdrIndex([adr!])).toContain("| A \\| B \\\\ C |");
  });

  it("flags ADR numbers used by more than one file", () => {
    const a = parseAdr(
      "0073-edi-webhook-replay-protection.md",
      "# ADR 0073: A\n## Status\nAccepted\n",
    );
    const b = parseAdr(
      "0073-another-decision.md",
      "# ADR 0073: B\n## Status\nProposed\n",
    );
    expect(findDuplicateNumbers([a!, b!])).toEqual(["0073"]);
    expect(renderAdrIndex([a!, b!])).toContain(
      "More than one ADR uses the number 0073",
    );
  });

  it("lists every ADR in the repository", () => {
    const adrDir = path.resolve(process.cwd(), "docs/adr");
    const files = fs
      .readdirSync(adrDir)
      .filter((name) => /^\d{4}-.+\.md$/.test(name));
    const adrs = collectAdrs(adrDir, { resolveDate: () => null });
    expect(adrs).toHaveLength(files.length);
    expect(adrs.every((adr) => adr.status !== "Unknown")).toBe(true);
  });
});
