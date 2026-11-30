/**
 * @file crossdock-cfs-deconsolidation.engine.test.ts
 * @description Unit tests for Multimodal Cross-Dock CFS Deconsolidation & Drayage Orchestrator Engine (ADR 0056 / T-84).
 * @module @atlas/tests/operations
 * @see {@link docs/adr/0056-multimodal-crossdock-cfs-deconsolidation-and-drayage-orchestrator.md}
 */

import { describe, it, expect } from "vitest";
import {
  reconcileOsdStrippingTally,
  planContainerDeconsolidation,
  optimizeDrayageMission,
  generateStrippingTallyXml,
  type ManifestHouseBillItem,
  type StrippingActuals,
  type DrayageMissionParameters,
} from "../../src/scm/engines/crossdock-cfs-deconsolidation.engine.js";

describe("Multimodal Cross-Dock CFS Deconsolidation Engine (ADR 0056 / T-84)", () => {
  const sampleManifestItems: ManifestHouseBillItem[] = [
    {
      hblNumber: "HBL-2026-LAX-001",
      shipperName: "Foxconn Industrial Internet (Shenzhen)",
      consigneeName: "Apple Logistics Americas (Reno NV)",
      destinationPostalCode: "89502",
      destinationCity: "Reno",
      destinationCountry: "US",
      manifestedPieceCount: 150,
      manifestedGrossWeightKg: 4500.0,
      manifestedVolumeCbm: 18.5,
      commodityDescription: "Telecom Switches & Servers",
      customsHold: "NONE",
    },
    {
      hblNumber: "HBL-2026-LAX-002",
      shipperName: "Samsung SDI Co., Ltd. (Busan)",
      consigneeName: "Tesla Gigafactory Texas (Austin TX)",
      destinationPostalCode: "78725",
      destinationCity: "Austin",
      destinationCountry: "US",
      manifestedPieceCount: 80,
      manifestedGrossWeightKg: 9200.0, // >8000 kg triggers FTL dedicated door
      manifestedVolumeCbm: 14.0,
      commodityDescription: "Lithium-Ion Energy Storage Modules",
      customsHold: "NONE",
    },
    {
      hblNumber: "HBL-2026-LAX-003",
      shipperName: "Tokyo Electron Ltd. (Yokohama)",
      consigneeName: "Intel Ocotillo Campus (Chandler AZ)",
      destinationPostalCode: "85286",
      destinationCity: "Chandler",
      destinationCountry: "US",
      manifestedPieceCount: 40,
      manifestedGrossWeightKg: 1800.0,
      manifestedVolumeCbm: 9.5,
      commodityDescription: "Semiconductor Etching Hardware",
      customsHold: "CBP_2H_COMMERCIAL_HOLD", // Customs hold requiring quarantine
    },
  ];

  const sampleActuals: StrippingActuals[] = [
    {
      hblNumber: "HBL-2026-LAX-001",
      actualPieceCount: 150,
      actualGrossWeightKg: 4500.0,
      actualVolumeCbm: 18.5,
      damagedPieceCount: 0,
      sealNumberVerified: true,
    },
    {
      hblNumber: "HBL-2026-LAX-002",
      actualPieceCount: 78, // 2 pieces short
      actualGrossWeightKg: 8970.0,
      actualVolumeCbm: 13.6,
      damagedPieceCount: 1, // 1 damaged piece
      damageRemarks: "Forklift puncture to wooden crate base.",
      sealNumberVerified: true,
    },
    {
      hblNumber: "HBL-2026-LAX-003",
      actualPieceCount: 40,
      actualGrossWeightKg: 1800.0,
      actualVolumeCbm: 9.5,
      damagedPieceCount: 0,
      sealNumberVerified: true,
    },
  ];

  it("should accurately reconcile OS&D discrepancies during cargo stripping", () => {
    // Test clean stripping
    const cleanOsd = reconcileOsdStrippingTally(
      sampleManifestItems[0],
      sampleActuals[0],
    );
    expect(cleanOsd.status).toBe("CLEAN");
    expect(cleanOsd.pieceVariance).toBe(0);
    expect(cleanOsd.requiresDiscrepancyClaim).toBe(false);

    // Test shortage + damage
    const shortDamagedOsd = reconcileOsdStrippingTally(
      sampleManifestItems[1],
      sampleActuals[1],
    );
    expect(shortDamagedOsd.status).toBe("SHORT_AND_DAMAGED");
    expect(shortDamagedOsd.pieceVariance).toBe(-2);
    expect(shortDamagedOsd.damagedPieces).toBe(1);
    expect(shortDamagedOsd.requiresDiscrepancyClaim).toBe(true);
    expect(shortDamagedOsd.remarks).toContain("Forklift puncture");
  });

  it("should plan container deconsolidation, assigning dock doors and propagating customs holds", () => {
    const plan = planContainerDeconsolidation({
      containerNumber: "MSKU8291045",
      mblNumber: "MSK-LAX-2026-9912",
      vesselName: "Maersk Mc-Kinney Moller",
      inboundDockDoor: "DOCK-IN-03",
      manifestItems: sampleManifestItems,
      actualsList: sampleActuals,
    });

    expect(plan.containerNumber).toBe("MSKU8291045");
    expect(plan.totalManifestedPieces).toBe(270);
    expect(plan.totalActualPieces).toBe(268);
    expect(plan.cleanHblCount).toBe(2);
    expect(plan.heldHblCount).toBe(1);
    expect(plan.doorAssignments.length).toBe(3);

    // HBL 3 has customs hold -> must be routed to bonded cage and quarantined
    const hbl3Assignment = plan.doorAssignments.find(
      (d) => d.hblNumber === "HBL-2026-LAX-003",
    );
    expect(hbl3Assignment?.canCrossDockImmediately).toBe(false);
    expect(hbl3Assignment?.outboundDockDoor).toBe("BONDED-CAGE-01");
    expect(hbl3Assignment?.holdReason).toContain("CBP_2H_COMMERCIAL_HOLD");

    // HBL 2 has heavy weight -> assigned to FTL
    const hbl2Assignment = plan.doorAssignments.find(
      (d) => d.hblNumber === "HBL-2026-LAX-002",
    );
    expect(hbl2Assignment?.outboundMode).toBe("FTL_DEDICATED");

    expect(plan.strippingTallyHash).toMatch(/^CFS-[0-9A-F]{8}$/);
    expect(plan.executionSummary).toContain("MSKU8291045");
  });

  it("should optimize drayage missions for dual-transaction round-trips", () => {
    const params: DrayageMissionParameters = {
      containerNumber: "TGHU9912041",
      terminalPortLocode: "USLAX",
      terminalName: "APM Terminals Pier 400",
      cfsHubName: "Atlas Pacific CFS Gateway",
      appointmentWindowStart: "2026-11-30T08:00:00Z",
      appointmentWindowEnd: "2026-11-30T10:00:00Z",
      containerType: "40HC",
      chassisType: "OWNED_TRI_AXLE",
      hasEmptyContainerReturn: true,
      emptyContainerNumber: "MSKU1092834",
      driverAvailableHours: 8.5,
    };

    const optimization = optimizeDrayageMission(params);

    expect(optimization.isDualMissionRoundTrip).toBe(true);
    expect(optimization.bobtailKilometersAvoided).toBeGreaterThan(30);
    expect(optimization.gateFeeAvoidedUsd).toBe(75.0);
    expect(optimization.dispatchActionSteps.length).toBe(4);
    expect(optimization.dispatchActionSteps[1]).toContain(
      "Outbound Empty Return",
    );
  });

  it("should generate a valid XML stripping tally sheet with hash seal", () => {
    const plan = planContainerDeconsolidation({
      containerNumber: "CMAU7182901",
      mblNumber: "CMA-2026-8812",
      vesselName: "CMA CGM Palais Royal",
      inboundDockDoor: "DOCK-IN-01",
      manifestItems: sampleManifestItems,
      actualsList: sampleActuals,
    });

    const xml = generateStrippingTallyXml(plan);

    expect(xml).toContain("<CfsStrippingTallyReport");
    expect(xml).toContain("<ContainerNumber>CMAU7182901</ContainerNumber>");
    expect(xml).toContain("<HeldHblCount>1</HeldHblCount>");
    expect(xml).toContain("<TallyHash>CFS-");
    expect(xml).toContain('<Discrepancy hbl="HBL-2026-LAX-002">');
  });
});
