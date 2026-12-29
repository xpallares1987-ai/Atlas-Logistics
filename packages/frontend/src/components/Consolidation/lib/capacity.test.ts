/**
 * @file capacity.test.ts
 * @description Unit tests for the capacity tone, the refused-change figures and the allocation table rows.
 * @module @atlas/frontend/components/Consolidation/lib/capacity.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { describe, expect, it } from "vitest";
import type { Allocation, ConsolidationMember, MasterCost } from "../types";
import {
  allocationRows,
  capacityFigures,
  capacityTone,
  loadTone,
  stowagePath,
} from "./capacity";

const line = (id: string): MasterCost => ({
  id,
  description: id,
  costCategory: "FREIGHT_BUY",
  vendorAddressId: null,
  vendorLabel: null,
  amount: 100,
  currency: "EUR",
  allocationBasis: "CHARGEABLE_WEIGHT",
});

const member = (id: string, cargoIncomplete = false): ConsolidationMember => ({
  id,
  fileId: `file_${id}`,
  fileNumber: `FILE-${id}`,
  legId: `leg_${id}`,
  houseDocumentId: null,
  houseDocumentNumber: null,
  packages: null,
  grossWeightKg: 1,
  volumeCbm: null,
  cargoSource: "MEMBER",
  cargoIncomplete,
  joinedAt: "2026-01-01T00:00:00.000Z",
});

const share = (
  masterCostId: string,
  memberId: string,
  amount: number,
  status: Allocation["status"] = "POSTED",
): Allocation => ({
  id: `${masterCostId}_${memberId}`,
  masterCostId,
  memberId,
  fileId: `file_${memberId}`,
  fileNumber: `FILE-${memberId}`,
  basisValue: 1,
  shareRatio: 0.5,
  amount,
  currency: "EUR",
  status,
});

describe("stowagePath", () => {
  it("carries the container and its ISO type", () => {
    expect(stowagePath("cnt&1", "22G1")).toBe(
      "/stowage-3d?container=cnt%261&iso=22G1",
    );
    expect(stowagePath("cnt_1", null)).toBe("/stowage-3d?container=cnt_1");
  });
});

describe("loadTone", () => {
  it.each([
    [9000, "ok"],
    [9001, "warning"],
    [10_000, "warning"],
    [10_001, "blocked"],
  ] as const)("grades %s of 10000 as %s", (used, tone) => {
    expect(loadTone(used, 10_000)).toBe(tone);
  });
});

describe("capacityTone", () => {
  it.each([
    [90, "ok"],
    [90.1, "warning"],
    [100, "warning"],
    [100.1, "blocked"],
  ] as const)("grades %s%% as %s", (percent, tone) => {
    expect(capacityTone(percent)).toBe(tone);
  });
});

describe("capacityFigures", () => {
  it("reads the figures of a CAPACITY_EXCEEDED error only", () => {
    const details = { weightPercent: 105, volumePercent: 10, percent: 105 };
    const refused = Object.assign(new Error("CAPACITY_EXCEEDED"), { details });
    expect(capacityFigures(refused)).toEqual(details);
    expect(capacityFigures(new Error("NOT_FOUND"))).toBeNull();
  });
});

describe("allocationRows", () => {
  it("groups shares by line in member order with a cent-exact total", () => {
    const [first, second] = allocationRows(
      [line("a"), line("b")],
      [member("m1"), member("m2", true)],
      [
        share("a", "m2", 33.34, "PENDING_NO_SHIPMENT"),
        share("a", "m1", 66.66),
        share("b", "m1", 0.1),
        share("b", "m2", 0.2),
      ],
    );
    expect(first!.rows.map((r) => r.fileNumber)).toEqual([
      "FILE-m1",
      "FILE-m2",
    ]);
    expect(first!.total).toBe(100);
    expect(first!.rows[1]).toMatchObject({
      pending: true,
      cargoIncomplete: true,
    });
    expect(second!.total).toBe(0.3);
  });

  it("gives a line without shares no rows", () => {
    expect(allocationRows([line("a")], [], [])[0]).toMatchObject({
      rows: [],
      total: 0,
    });
  });
});
