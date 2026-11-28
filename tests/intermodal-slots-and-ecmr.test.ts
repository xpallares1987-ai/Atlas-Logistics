/**
 * @file intermodal-slots-and-ecmr.test.ts
 * @description Integration test suite for Intermodal Rail Terminal Slots and UNECE e-CMR eIDAS sequential digital signatures.
 * @module tests/intermodal-slots-and-ecmr
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db } from "../src/db/index.js";
import {
  railTerminalSlots,
  roadConsignments,
  railTerminals,
} from "../src/db/schema/index.js";
import { RailTerminalSlotService } from "../src/modules/rail/rail-terminal-slot.service.js";
import { RoadEcmrSignatureService } from "../src/modules/road-freight/road-ecmr-signature.service.js";
import { eq } from "drizzle-orm";

describe("Intermodal Rail Slots & e-CMR eIDAS Telematics Gateway", () => {
  const testSlotIds: string[] = [];
  const testConsignmentId = `test_road_ecmr_${Date.now()}`;
  const testTerminalId = "test_term_tmz";

  beforeAll(async () => {
    // Ensure test terminal exists
    await db
      .insert(railTerminals)
      .values({
        id: testTerminalId,
        uicStationCode: "71999",
        name: "Terminal Test Zaragoza Plaza (tmZ)",
        city: "Zaragoza",
        countryCode: "ES",
        trackGauge: "IBERIAN_1668",
        isGaugeTransferNode: false,
        hasElectrification: true,
        maxTrackCapacityMeters: 750,
        storageTeuCapacity: 5000,
        createdAt: new Date().toISOString(),
      })
      .onConflictDoNothing();

    // Insert test road consignment
    await db
      .insert(roadConsignments)
      .values({
        id: testConsignmentId,
        consignmentNumber: `CMR-TEST-${Date.now().toString().slice(-6)}`,
        consignmentType: "INTERNATIONAL_CMR",
        status: "PLANNED",
        senderName: "Iberia Test Sender SA",
        senderAddress: "Polígono PLAZA Vía 12",
        senderCountry: "España (ES)",
        consigneeName: "France Test Consignee SARL",
        consigneeAddress: "Port de Marseille Fos",
        consigneeCountry: "France (FR)",
        carrierName: "Trans-Iberia Intermodal Express",
        carrierVat: "ESA99112233",
        tractorPlate: "9912-KLP",
        trailerPlate: "R-4412-BCN",
        driverName: "Alejandro Ruiz",
        driverLicense: "ES-12345678-C",
        originCity: "Zaragoza",
        destinationCity: "Marseille",
        totalDistanceKm: 650.0,
        estimatedDrivingHours: 8.5,
        requiredRestBreaksCount: 2,
        pickupDate: new Date(),
        totalPallets: 24,
        totalGrossWeightKg: 16500.0,
        trailerFloorUtilizationPct: 72.7,
        isAdrHazardous: false,
        goodsDescription: "Componentes industriales de automoción",
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .onConflictDoNothing();
  });

  afterAll(async () => {
    // Scoped test teardown: delete strictly created test entities
    for (const slotId of testSlotIds) {
      await db
        .delete(railTerminalSlots)
        .where(eq(railTerminalSlots.id, slotId));
    }
    await db
      .delete(roadConsignments)
      .where(eq(roadConsignments.id, testConsignmentId));
    await db.delete(railTerminals).where(eq(railTerminals.id, testTerminalId));
  });

  it("reserves an intermodal rail terminal slot and transitions lifecycle (GATE_IN -> GATE_OUT)", async () => {
    const slot = await RailTerminalSlotService.reserveSlot({
      terminalId: testTerminalId,
      transportMode: "DRAYAGE_TRUCK",
      direction: "GATE_IN",
      slotTime: new Date(Date.now() + 3600000).toISOString(),
      containerIsoCode: "MSKU9284712",
      bookingReference: "BK-2026-67116",
      drayageHaulier: "Transportes Marítimos del Ebro",
      tractorPlate: "9912-KLP",
      driverName: "Alejandro Ruiz",
      assignedTrackOrLane: "Lane 2 - Buffer Track 3",
      grossMassKg: 24500,
      sealNumber: "SEAL-ES-99214",
    });

    expect(slot).toBeDefined();
    expect(slot.id).toMatch(/^slot_/);
    expect(slot.status).toBe("RESERVED");
    expect(slot.containerIsoCode).toBe("MSKU9284712");
    testSlotIds.push(slot.id);

    // Transition to GATE_IN
    const gateInSlot = await RailTerminalSlotService.updateSlotStatus(slot.id, {
      status: "GATE_IN",
      assignedTrackOrLane: "Track 4 - Wagon Placement",
      remarks: "Camión verificado en báscula de entrada. Precinto intacto.",
    });

    expect(gateInSlot).toBeDefined();
    expect(gateInSlot?.status).toBe("GATE_IN");
    expect(gateInSlot?.actualGateInTime).toBeDefined();
    expect(gateInSlot?.assignedTrackOrLane).toBe("Track 4 - Wagon Placement");

    // Transition to GATE_OUT
    const gateOutSlot = await RailTerminalSlotService.updateSlotStatus(
      slot.id,
      {
        status: "GATE_OUT",
        remarks:
          "Contenedor cargado sobre vagón Sggmrss. Camión sale de terminal.",
      },
    );

    expect(gateOutSlot).toBeDefined();
    expect(gateOutSlot?.status).toBe("GATE_OUT");
    expect(gateOutSlot?.actualGateOutTime).toBeDefined();
  });

  it("enforces three-party eIDAS sequential digital signatures on road e-CMR", async () => {
    // 1. Attempt CARRIER before CONSIGNOR (must fail)
    await expect(
      RoadEcmrSignatureService.signConsignment(testConsignmentId, {
        role: "CARRIER",
        signatoryName: "Chófer Invalido",
      }),
    ).rejects.toThrow(/Cannot sign as CARRIER before CONSIGNOR/);

    // 2. Sign as CONSIGNOR
    const consignorRes = await RoadEcmrSignatureService.signConsignment(
      testConsignmentId,
      {
        role: "CONSIGNOR",
        signatoryName: "Elena Martos (Jefa de Almacén)",
        gpsCoordinates: { latitude: 41.6561, longitude: -0.8773 },
      },
    );

    expect(consignorRes.status).toBe("DISPATCHED");
    expect(consignorRes.signatures).toHaveLength(1);
    expect(consignorRes.signatures[0].role).toBe("CONSIGNOR");
    expect(consignorRes.signatureChainSha256).toBeDefined();

    // 3. Attempt CONSIGNEE before CARRIER (must fail)
    await expect(
      RoadEcmrSignatureService.signConsignment(testConsignmentId, {
        role: "CONSIGNEE",
        signatoryName: "Destinatario Prematuro",
      }),
    ).rejects.toThrow(/Cannot sign as CONSIGNEE before CARRIER/);

    // 4. Sign as CARRIER
    const carrierRes = await RoadEcmrSignatureService.signConsignment(
      testConsignmentId,
      {
        role: "CARRIER",
        signatoryName: "Alejandro Ruiz (Conductor)",
        carrierReservations: "Carga estibada y trincada. 24 pallets conformes.",
        gpsCoordinates: { latitude: 41.6565, longitude: -0.877 },
      },
    );

    expect(carrierRes.status).toBe("IN_TRANSIT");
    expect(carrierRes.signatures).toHaveLength(2);
    expect(carrierRes.signatures[1].role).toBe("CARRIER");

    // 5. Sign as CONSIGNEE
    const consigneeRes = await RoadEcmrSignatureService.signConsignment(
      testConsignmentId,
      {
        role: "CONSIGNEE",
        signatoryName: "Jean-Pierre Durand (Réception Fos)",
        consigneeRemarks:
          "Mercancía recibida en perfecto estado. Precinto conforme.",
        gpsCoordinates: { latitude: 43.4384, longitude: 4.8872 },
      },
    );

    expect(consigneeRes.status).toBe("DELIVERED");
    expect(consigneeRes.signatures).toHaveLength(3);
    expect(consigneeRes.signatures[2].role).toBe("CONSIGNEE");

    // 6. Verify signature chain integrity
    const verificationRes =
      await RoadEcmrSignatureService.verifyConsignmentSignatures(
        testConsignmentId,
      );
    expect(verificationRes.verification.isValid).toBe(true);
    expect(verificationRes.verification.validChain).toBe(true);
    expect(verificationRes.verification.signaturesVerified).toBe(3);
    expect(verificationRes.verification.missingRoles).toEqual([]);
    expect(verificationRes.qrInspectionPayload).toBeDefined();
    expect(verificationRes.qrInspectionPayload.status).toBe(
      "DELIVERED_TO_CONSIGNEE",
    );
  });
});
