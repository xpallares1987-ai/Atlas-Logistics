/**
 * @file milestones.test.ts
 * @description Tests for milestone grouping and datetime-local conversion helpers.
 * @module @atlas/frontend/components/ShipmentFile/lib/__tests__
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { describe, expect, it } from "vitest";
import type { FileMilestone } from "../../types/index";
import {
  fromDatetimeLocal,
  groupMilestonesBySegment,
  toDatetimeLocal,
} from "../index";

const m = (id: string, segmentId: string | null, occurrence = 0) =>
  ({ id, segmentId, occurrence }) as unknown as FileMilestone;

describe("groupMilestonesBySegment", () => {
  it("groups by segmentId and skips milestones without a segment", () => {
    const map = groupMilestonesBySegment([
      m("a", "s1"),
      m("b", "s2"),
      m("c", "s1", 1),
      m("d", null),
    ]);
    expect(map.get("s1")?.map((x) => x.id)).toEqual(["a", "c"]);
    expect(map.get("s2")?.map((x) => x.id)).toEqual(["b"]);
    expect(map.size).toBe(2);
  });
});

describe("datetime-local conversion", () => {
  it("returns empty string for null or invalid input", () => {
    expect(toDatetimeLocal(null)).toBe("");
    expect(toDatetimeLocal("nope")).toBe("");
  });
  it("round-trips through an ISO string", () => {
    const iso = "2026-03-04T10:30:00.000Z";
    expect(fromDatetimeLocal(toDatetimeLocal(iso))).toBe(iso);
  });
  it("returns undefined for an empty value", () => {
    expect(fromDatetimeLocal("")).toBeUndefined();
  });
});
