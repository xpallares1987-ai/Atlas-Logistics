/**
 * @file history.test.ts
 * @description Tests for mergeHistory.
 * @module @atlas/frontend/components/ShipmentFile/lib/__tests__
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { describe, expect, it } from "vitest";
import { mergeHistory } from "../index";
import type { MilestoneCorrection, MilestoneEstimate } from "../../types/index";

const corr = (id: string, createdAt: string) =>
  ({ id, createdAt }) as MilestoneCorrection;
const est = (id: string, recordedAt: string) =>
  ({ id, recordedAt }) as MilestoneEstimate;

describe("mergeHistory", () => {
  it("interleaves both kinds newest first", () => {
    const merged = mergeHistory({
      corrections: [
        corr("c1", "2026-01-03T00:00:00.000Z"),
        corr("c2", "2026-01-01T00:00:00.000Z"),
      ],
      estimates: [est("e1", "2026-01-02T00:00:00.000Z")],
    });
    expect(merged.map((e) => e.row.id)).toEqual(["c1", "e1", "c2"]);
    expect(merged.map((e) => e.kind)).toEqual([
      "correction",
      "estimate",
      "correction",
    ]);
  });
  it("breaks ties by id descending", () => {
    const t = "2026-01-01T00:00:00.000Z";
    const merged = mergeHistory({
      corrections: [corr("a", t)],
      estimates: [est("b", t)],
    });
    expect(merged.map((e) => e.row.id)).toEqual(["b", "a"]);
  });
  it("returns an empty list for empty history", () =>
    expect(mergeHistory({ corrections: [], estimates: [] })).toEqual([]));
});
