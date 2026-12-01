/**
 * @file cross-border-rail-cim-smgs.test.ts
 * @description Unit tests for CrossBorderRailCimSmgsEngine (ADR 0071).
 * Tests CIT/OSJD unified consignment note generation, dual-regime liability mapping,
 * border gauge exchange validation, and NCTS Phase 5 electronic transit synthesis.
 * @module @atlas/scm/engines/cross-border-rail-cim-smgs.test
 * @see {@link docs/adr/0071-autonomous-cross-border-rail-cim-smgs-engine.md}
 */

import { describe, it, expect } from "vitest";
import {
  CrossBorderRailCimSmgsEngine,
  type CimSmgsConsignmentRequest,
} from "../../src/scm/engines/cross-border-rail-cim-smgs.engine.js";

describe("CrossBorderRailCimSmgsEngine", () => {
  const engine = new CrossBorderRailCimSmgsEngine();

  const validRequest: CimSmgsConsignmentRequest = {
    consignmentId: "RAIL-EXP-2026-001",
    departureStationName: "Duisburg Intermodal Terminal",
    departureStationCode: "8012345",
    destinationStationName: "Almaty 1",
    destinationStationCode: "2700012",
    interchangeCode: "MALASZEWICZE_BREST",
    shipper: {
      name: "Rhein-Ruhr Logistics GmbH",
      address: "Kanalstr. 12, Duisburg",
      countryIso: "DE",
      eori: "DE1234567890",
    },
    consignee: {
      name: "Kazakhstan Mining Equipment LLP",
      address: "Dostyk Ave 45, Almaty",
      countryIso: "KZ",
    },
    wagons: [
      {
        wagonNumber: "31 80 4552 101-1",
        axleCount: 4,
        tareWeightKg: 21500,
        netCargoWeightKg: 42000,
        containerId: "MSKU1122334",
        sealNumber: "DE-SEAL-99881",
        nhmCode: "84742000",
        hsCode: "847420",
        cargoDescriptionEn: "Crushing and grinding machines for minerals",
        cargoDescriptionRu: "Дробильные и измельчительные машины",
      },
      {
        wagonNumber: "31 80 4552 102-9",
        axleCount: 4,
        tareWeightKg: 21500,
        netCargoWeightKg: 38500,
        containerId: "MSKU4455667",
        sealNumber: "DE-SEAL-99882",
        nhmCode: "84742000",
        hsCode: "847420",
        cargoDescriptionEn: "Industrial stone sorting screens",
        cargoDescriptionRu: "Сортировочные грохоты",
      },
    ],
  };

  describe("CIM/SMGS Common Consignment Note Generation", () => {
    it("should generate unified CIM/SMGS note with dual carrier liability clauses", () => {
      const note = engine.generateCimSmgsConsignment(validRequest);

      expect(note.unifiedRegime).toBe("UNIFIED_CIM_SMGS");
      expect(note.totalWagons).toBe(2);
      expect(note.totalNetWeightKg).toBe(80500);
      expect(note.totalGrossWeightKg).toBe(123500);
      expect(note.interchangeStation.code).toBe("MALASZEWICZE_BREST");
      expect(note.carrierLiability.cimLegLiabilitySdrPerKg).toBe(17.0);
      expect(note.copiesRequired.length).toBe(5);
      expect(note.customsValidation.nctsPhase5Ready).toBe(true);
    });

    it("should flag validation defects when seals or NHM codes are missing", () => {
      const invalidRequest: CimSmgsConsignmentRequest = {
        ...validRequest,
        wagons: [
          {
            wagonNumber: "31 80 4552 999-9",
            axleCount: 4,
            tareWeightKg: 21500,
            netCargoWeightKg: 30000,
            sealNumber: "", // Missing seal
            nhmCode: "", // Missing NHM
            hsCode: "847420",
            cargoDescriptionEn: "Unsealed test wagon",
          },
        ],
      };

      const note = engine.generateCimSmgsConsignment(invalidRequest);

      expect(note.customsValidation.nctsPhase5Ready).toBe(false);
      expect(
        note.customsValidation.missingFields.length,
      ).toBeGreaterThanOrEqual(2);
    });
  });

  describe("NCTS Phase 5 Electronic Rail Transit Synthesis", () => {
    it("should synthesize IE015 transit payload from certified CIM/SMGS note", () => {
      const note = engine.generateCimSmgsConsignment(validRequest);
      const ncts = engine.convertToNctsPhase5(note, "T1");

      expect(ncts.declarationStatus).toBe("IE015_SYNTHESIZED");
      expect(ncts.typeOfDeclaration).toBe("T1");
      expect(ncts.transportModeAtBorder).toBe(2); // Rail mode
      expect(ncts.totalWagonsCount).toBe(2);
      expect(ncts.sealsAffixed.length).toBe(2);
      expect(ncts.sealsAffixed).toContain("DE-SEAL-99881");
      expect(ncts.electronicConsignmentNoteRef).toBe(
        note.consignmentNoteNumber,
      );
    });

    it("should throw error when attempting NCTS synthesis on defective consignment", () => {
      const note = engine.generateCimSmgsConsignment({
        ...validRequest,
        wagons: [
          {
            ...validRequest.wagons[0],
            sealNumber: "",
          },
        ],
      });

      expect(() => engine.convertToNctsPhase5(note)).toThrowError(
        /Cannot synthesize NCTS Phase 5/,
      );
    });
  });
});
