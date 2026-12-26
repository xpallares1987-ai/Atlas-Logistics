/**
 * @file legForm.test.ts
 * @description Unit tests for the leg drawer's form-state helpers.
 * @module @atlas/frontend/components/ShipmentFile/lib/__tests__/legForm
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { describe, expect, it } from "vitest";
import {
  bulkInputFromDraft,
  draftFromLeg,
  draftFromProposal,
  draftIsIncomplete,
  emptyLegDraft,
  isVesselMode,
  legInputFromDraft,
  withLegMode,
} from "../legForm";
import type { FileLeg, ProposedLeg } from "../../types/index";

// ==== 1. FIXTURES ====

const seaLeg: FileLeg = {
  id: "test_leg_1",
  fileId: "test_f1",
  segmentId: "test_seg_main",
  segmentCode: "MAIN_CARRIAGE",
  sequence: 1,
  mode: "SEA",
  fromAddressId: "test_pol",
  toAddressId: "test_pod",
  contractingCarrierAddressId: "test_oca",
  performingCarrierAddressId: null,
  transportMeansName: "TEST VESSEL",
  transportRef: "001E",
  imoNumber: "9811000",
  loadType: "FCL",
  proposedFromLinkId: null,
  canEdit: true,
  milestones: [],
  fromLabel: "Test POL, Test City",
  toLabel: "Test POD, Test City",
  contractingCarrierLabel: "Test Ocean Carrier",
  performingCarrierLabel: null,
  consolidation: null,
  createdAt: null,
  updatedAt: null,
};

const proposed: ProposedLeg = {
  segmentCode: "MAIN_CARRIAGE",
  mode: "SEA",
  loadType: "LCL",
  fromAddressId: "test_pol",
  toAddressId: null,
  contractingCarrierAddressId: null,
  transportMeansName: null,
  transportRef: "002W",
  plannedDepartureAt: "2026-12-30T10:00:00.000Z",
  proposedFromLinkId: "test_link_1",
  incomplete: true,
  unresolved: ["to", "carrier"],
};

// ==== 2. BUILDERS ====

describe("leg drafts", () => {
  it("starts empty on the given segment", () => {
    const d = emptyLegDraft("PRE_CARRIAGE");
    expect(d.segmentCode).toBe("PRE_CARRIAGE");
    expect(d.mode).toBe("ROAD");
    expect(d.fromAddressId).toBeNull();
    expect(d.transportRef).toBe("");
  });

  it("starts a main-carriage draft at sea", () => {
    expect(emptyLegDraft("MAIN_CARRIAGE").mode).toBe("SEA");
  });

  it("copies a saved leg with its labels", () => {
    const d = draftFromLeg(seaLeg);
    expect(d.transportMeansName).toBe("TEST VESSEL");
    expect(d.labels.from).toBe("Test POL, Test City");
    expect(d.labels.contracting).toBe("Test Ocean Carrier");
    expect(d.imoNumber).toBe("9811000");
  });

  it("copies a proposed leg with its provenance", () => {
    const d = draftFromProposal(proposed);
    expect(d.proposedFromLinkId).toBe("test_link_1");
    expect(d.plannedDepartureAt).toBe("2026-12-30T10:00:00.000Z");
    expect(d.loadType).toBe("LCL");
    expect(draftIsIncomplete(d)).toBe(true);
  });

  it("is complete with both ends and a carrier", () => {
    expect(draftIsIncomplete(draftFromLeg(seaLeg))).toBe(false);
  });
});

// ==== 3. MODE SWITCH ====

describe("withLegMode", () => {
  it("knows the vessel modes", () => {
    expect(isVesselMode("SEA")).toBe(true);
    expect(isVesselMode("BARGE")).toBe(true);
    expect(isVesselMode("ROAD")).toBe(false);
  });

  it("keeps carriers when the carrier type stays the same", () => {
    const d = withLegMode(draftFromLeg(seaLeg), "BARGE");
    expect(d.contractingCarrierAddressId).toBe("test_oca");
    expect(d.imoNumber).toBe("9811000");
  });

  it("clears carriers and vessel fields on a carrier-type change", () => {
    const d = withLegMode(draftFromLeg(seaLeg), "AIR");
    expect(d.contractingCarrierAddressId).toBeNull();
    expect(d.labels.contracting).toBeNull();
    expect(d.imoNumber).toBe("");
    expect(d.loadType).toBeNull();
    expect(d.fromAddressId).toBe("test_pol");
  });
});

// ==== 4. REQUEST BODIES ====

describe("request bodies", () => {
  it("trims text fields and sends empty ones as null", () => {
    const d = {
      ...draftFromLeg(seaLeg),
      transportMeansName: "  ",
      transportRef: " 003E ",
    };
    const body = legInputFromDraft(d);
    expect(body.transportMeansName).toBeNull();
    expect(body.transportRef).toBe("003E");
    expect(body.imoNumber).toBe("9811000");
  });

  it("sends no vessel fields for road legs", () => {
    const d = { ...emptyLegDraft("ON_CARRIAGE"), imoNumber: "9811000" };
    const body = legInputFromDraft(d);
    expect(body.imoNumber).toBeNull();
    expect(body.loadType).toBeNull();
  });

  it("adds provenance and the planned departure to bulk rows", () => {
    const body = bulkInputFromDraft(draftFromProposal(proposed));
    expect(body.proposedFromLinkId).toBe("test_link_1");
    expect(body.plannedDepartureAt).toBe("2026-12-30T10:00:00.000Z");
    expect(body.segmentCode).toBe("MAIN_CARRIAGE");
  });
});
