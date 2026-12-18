/**
 * @file segment-badge.test.ts
 * @description Tests for segmentBadge and buildFilesPath.
 * @module @atlas/frontend/components/ShipmentFile/lib/__tests__
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { describe, expect, it } from "vitest";
import { buildFilesPath, segmentBadge } from "../index";

describe("segmentBadge", () => {
  it.each([
    ["OWN", "own"],
    ["COUNTERPARTY", "counterparty"],
    ["PROVIDER_SCOPE", "provider"],
    ["OUT_OF_SCOPE", "out"],
    [null, "unknown"],
  ] as const)("maps %s to tone %s", (ownership, tone) => {
    const badge = segmentBadge(ownership);
    expect(badge.tone).toBe(tone);
    expect(badge.label.length).toBeGreaterThan(0);
  });
});

describe("buildFilesPath", () => {
  it("returns the bare path without filters", () => {
    expect(buildFilesPath()).toBe("/files");
    expect(buildFilesPath({ q: "  " })).toBe("/files");
  });
  it("serializes filters", () => {
    expect(buildFilesPath({ status: "IN_TRANSIT", q: "FILE-1" })).toBe(
      "/files?status=IN_TRANSIT&q=FILE-1",
    );
  });
});
