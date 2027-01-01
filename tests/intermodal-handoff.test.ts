/**
 * @file intermodal-handoff.test.ts
 * @description Integration tests for Intermodal Rail-to-Road Handoff (COTIF CIM to UNECE e-CMR / Carta de Porte conversion and terminal slot status update).
 * @module @atlas/tests/intermodal-handoff
 */

import { describe, it, expect, beforeAll } from "vitest";
import { IntermodalHandoffService } from "../src/modules/rail/intermodal-handoff.service.js";
import { db } from "../src/db/index.js";
import {
  railTerminals,
  railCorridors,
  railConsignments,
  railTerminalSlots,
} from "../src/db/schema/rail.js";
import { roadConsignments } from "../src/db/schema/road_freight.js";
import { eq } from "drizzle-orm";

describe("Intermodal Rail-to-Road Handoff Service", () => {
  const testTerminalOriginId = "test_term_handoff_origin";
  const testTerminalDestId = "test_term_handoff_dest";
  const testCorridorId = "test_corr_handoff_med";
  const testCimId = "test_cim_handoff_01";
  const testSlotId = "test_slot_handoff_01";

  beforeAll(async () => {
    // 1. Ensure test rail corridor exists
    await db
      .insert(railCorridors)
      .values({
        id: testCorridorId,
        code: "MED_HANDOFF",
        name: "Corredor Mediterráneo Handoff Test",
        description: "Test Corridor",
        originNode: "ESBCN",
        destinationNode: "FRMPL",
        maxTrainLengthMeters: 750,
        maxAxleLoadCategory: "D",
        gaugeProfile: "P400_GA",
        electrificationKv: 25.0,
        createdAt: new Date().toISOString(),
      })
      .onConflictDoNothing();

    // 2. Ensure origin terminal exists
    await db
      .insert(railTerminals)
      .values({
        id: testTerminalOriginId,
        uicStationCode: "71991",
        name: "Terminal TMZ Zaragoza Plaza Handoff",
        city: "Zaragoza",
        countryCode: "ES",
        trackGauge: "IBERIAN_1668",
        isGaugeTransferNode: false,
        hasElectrification: true,
        maxTrackCapacityMeters: 750,
        storageTeuCapacity: 3000,
        createdAt: new Date().toISOString(),
      })
      .onConflictDoNothing();

    // 3. Ensure destination terminal exists
    await db
      .insert(railTerminals)
      .values({
        id: testTerminalDestId,
        uicStationCode: "71992",
        name: "Terminal BEST Barcelona Prat Handoff",
        city: "Barcelona",
        countryCode: "ES",
        trackGauge: "UIC_1435",
        isGaugeTransferNode: false,
        hasElectrification: true,
        maxTrackCapacityMeters: 750,
        storageTeuCapacity: 5000,
        createdAt: new Date().toISOString(),
      })
      .onConflictDoNothing();

    // 4. Ensure test CIM rail consignment exists
    await db
      .insert(railConsignments)
      .values({
        id: testCimId,
        cimNumber: "CIM-2026-HANDOFF-99",
        senderName: "Bayer CropScience Hispania S.L.",
        senderAddress: "Pol. Ind. Químico Sur, 50012 Zaragoza",
        senderVat: "ESA50112233",
        consigneeName: "Novartis Farmacéutica S.A.",
        consigneeAddress: "Gran Via de les Corts Catalanes, 764, Barcelona",
        consigneeVat: "ESA08123456",
        originTerminalId: testTerminalOriginId,
        destinationTerminalId: testTerminalDestId,
        corridorId: testCorridorId,
        railwayUndertakingRu: "Captrain España S.A.",
        declaredGoodsDescription: "Agroquímicos formulados y disolventes",
        nhmCommodityCode: "380891",
        ridHazardousClass: "3",
        unNumber: "UN1993",
        totalGrossMassTonnes: 24.5,
        totalTeu: 2,
        commercialContractRef: "CT-RAIL-ROAD-2026",
        customsStatus: "T1",
        status: "DELIVERED",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .onConflictDoNothing();

    // 5. Ensure test terminal slot exists
    await db
      .insert(railTerminalSlots)
      .values({
        id: testSlotId,
        slotReference: "SLOT-2026-BEST-HANDOFF-01",
        terminalId: testTerminalDestId,
        transportMode: "DRAYAGE_TRUCK",
        direction: "GATE_IN",
        slotTime: "2026-11-28T20:00:00Z",
        status: "RESERVED",
        containerIsoCode: "MSKU9284712",
        bookingReference: "BK-2026-67116",
        assignedTrackOrLane: "Lane 3 / Gate In",
        grossMassKg: 24500,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .onConflictDoNothing();
  });

  it("converts a CIM Rail Consignment into an e-CMR / Carta de Porte road consignment with inherited data", async () => {
    const result = await IntermodalHandoffService.convertCimToRoadConsignment({
      railConsignmentId: testCimId,
      carrierName: "Trans-Intermodal Express S.L.",
      carrierVat: "ESB99887766",
      tractorPlate: "4589-MKB",
      trailerPlate: "R-1245-BCD",
      driverName: "Carlos Ruiz Morales",
      driverLicense: "B2-99881122",
      driverPhone: "+34 611 223 344",
      destinationCity: "Barcelona",
      destinationAddress: "Pol. Ind. Zona Franca, Sector B, Nave 12",
      totalDistanceKm: 45,
      terminalSlotId: testSlotId,
    });

    expect(result.success).toBe(true);
    expect(result.cimConsignmentId).toBe(testCimId);
    expect(result.cimNumber).toBe("CIM-2026-HANDOFF-99");
    expect(result.roadConsignment).toBeDefined();
    expect(result.roadConsignment.consignmentNumber).toMatch(/^CDP-\d{4}-/);
    expect(result.roadConsignment.carrierName).toBe(
      "Trans-Intermodal Express S.L.",
    );
    expect(result.roadConsignment.tractorPlate).toBe("4589-MKB");
    expect(result.roadConsignment.originCity).toBe("Barcelona");
    expect(result.roadConsignment.destinationCity).toBe("Barcelona");
    expect(result.roadConsignment.totalGrossWeightKg).toBe(24500);

    // Verify ADR inheritance from CIM RID hazardous class
    expect(result.adrEvaluation.isHazardous).toBe(true);
    expect(result.adrEvaluation.tunnelRestrictionCodes).toContain("(D/E)");

    // Verify terminal slot was updated to GATE_IN with haulier and vehicle details
    expect(result.terminalSlot).toBeDefined();
    expect(result.terminalSlot?.status).toBe("GATE_IN");
    expect(result.terminalSlot?.drayageHaulier).toBe(
      "Trans-Intermodal Express S.L.",
    );
    expect(result.terminalSlot?.tractorPlate).toBe("4589-MKB");
    expect(result.terminalSlot?.actualGateInTime).not.toBeNull();

    // Verify database record persisted
    const dbRoad = await db
      .select()
      .from(roadConsignments)
      .where(eq(roadConsignments.id, result.roadConsignment.id))
      .limit(1);

    expect(dbRoad.length).toBe(1);
    expect(dbRoad[0].senderName).toBe("Bayer CropScience Hispania S.L.");
    expect(dbRoad[0].consigneeName).toBe("Novartis Farmacéutica S.A.");
  });
});
