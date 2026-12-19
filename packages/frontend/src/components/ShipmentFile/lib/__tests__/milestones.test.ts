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
  planMilestoneEdit,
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

describe("planMilestoneEdit", () => {
  const existing = {
    plannedAt: "2026-03-01T08:00:00.000Z",
    estimatedAt: "2026-03-02T08:00:00.000Z",
    actualAt: "2026-03-03T08:00:00.000Z",
  };
  const same = {
    planned: toDatetimeLocal(existing.plannedAt),
    estimated: toDatetimeLocal(existing.estimatedAt),
    actual: toDatetimeLocal(existing.actualAt),
  };

  it("excludes unchanged fields and is not dirty", () => {
    const plan = planMilestoneEdit(existing, same, "");
    expect(plan).toEqual({ dirty: false, needsReason: false, body: {} });
  });
  it("sends a cleared estimate as null without needing a reason", () => {
    const plan = planMilestoneEdit(existing, { ...same, estimated: "" }, "");
    expect(plan.dirty).toBe(true);
    expect(plan.needsReason).toBe(false);
    expect(plan.body).toEqual({ estimatedAt: null });
  });
  it("sends a cleared actual as null and requires a reason (I7)", () => {
    const plan = planMilestoneEdit(existing, { ...same, actual: "" }, " typo ");
    expect(plan.dirty).toBe(true);
    expect(plan.needsReason).toBe(true);
    expect(plan.body).toEqual({ actualAt: null, correctionReason: "typo" });
  });
  it("flags a cleared actual without a reason so the row can block the save", () => {
    const plan = planMilestoneEdit(existing, { ...same, actual: "" }, "  ");
    expect(plan.needsReason).toBe(true);
    expect("correctionReason" in plan.body).toBe(false);
  });
  it("does not send a clear for fields that were already empty", () => {
    const empty = { plannedAt: null, estimatedAt: null, actualAt: null };
    const plan = planMilestoneEdit(
      empty,
      { planned: "", estimated: "", actual: "" },
      "",
    );
    expect(plan).toEqual({ dirty: false, needsReason: false, body: {} });
  });
  it("requires a reason when a non-empty actual overwrites an existing one", () => {
    const actual = toDatetimeLocal("2026-03-04T08:00:00.000Z");
    const plan = planMilestoneEdit(existing, { ...same, actual }, " fix ");
    expect(plan.dirty).toBe(true);
    expect(plan.needsReason).toBe(true);
    expect(plan.body.actualAt).toBe(fromDatetimeLocal(actual));
    expect(plan.body.correctionReason).toBe("fix");
  });
  it("does not require a reason for a first actual", () => {
    const actual = toDatetimeLocal("2026-03-04T08:00:00.000Z");
    const plan = planMilestoneEdit(
      { ...existing, actualAt: null },
      { ...same, actual },
      "",
    );
    expect(plan.needsReason).toBe(false);
    expect(plan.body.actualAt).toBeDefined();
  });
  it("still clears planned with null", () => {
    const plan = planMilestoneEdit(existing, { ...same, planned: "" }, "");
    expect(plan.dirty).toBe(true);
    expect(plan.body.plannedAt).toBeNull();
  });
});
