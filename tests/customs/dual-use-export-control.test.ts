/**
 * @file dual-use-export-control.test.ts
 * @description Unit test suite for DualUseExportControlEngine (ADR 0070).
 * Tests EU 2021/821 Annex I & ECCN classification, Note 3 crypto exemptions,
 * UGEA EU001 allied destination licensing, Catch-All military clauses, and arms embargo blocks.
 * @module @atlas/scm/engines/dual-use-export-control.test
 * @see {@link docs/adr/0070-autonomous-dual-use-goods-export-control-engine.md}
 */

import { describe, it, expect } from "vitest";
import {
  DualUseExportControlEngine,
  type ExportConsignmentItem,
  type EndUserContext,
} from "../../src/scm/engines/dual-use-export-control.engine.js";

describe("DualUseExportControlEngine", () => {
  const engine = new DualUseExportControlEngine();

  describe("Controlled Dual-Use & UGEA EU001 Determination", () => {
    it("should clear dual-use item (5A002) for export to USA under UGEA EU001", () => {
      const item: ExportConsignmentItem = {
        itemSku: "SEC-ROUTER-99",
        description: "Enterprise VPN Hardware Security Module",
        hsCode: "85176200",
        eccnCode: "5A002",
        valueEur: 15000,
        quantity: 2,
      };

      const endUser: EndUserContext = {
        consigneeName: "Acme Cloud Services Inc",
        destinationCountryIso: "US",
        isMilitaryOrDefenseEndUser: false,
        statedEndUse: "Commercial financial cloud datacenter",
      };

      const result = engine.evaluateItem(item, endUser);

      expect(result.isControlledDualUse).toBe(true);
      expect(result.licenseRequirement).toBe("UGEA_GENERAL_AUTHORISATION");
      expect(result.applicableUgea).toBe("EU001");
      expect(result.clearanceStatus).toBe("CLEARED");
    });

    it("should hold dual-use item (7A003) for individual license when exporting to non-UGEA destination", () => {
      const item: ExportConsignmentItem = {
        itemSku: "NAV-GYRO-01",
        description: "Fiber Optic Gyroscope Assembly",
        hsCode: "90142000",
        eccnCode: "7A003",
        valueEur: 45000,
        quantity: 1,
      };

      const endUser: EndUserContext = {
        consigneeName: "Civilian Maritime Survey Ltd",
        destinationCountryIso: "BR", // Brazil (non-EU001)
        isMilitaryOrDefenseEndUser: false,
        statedEndUse: "Hydrographic seabed topography survey",
      };

      const result = engine.evaluateItem(item, endUser);

      expect(result.isControlledDualUse).toBe(true);
      expect(result.licenseRequirement).toBe("INDIVIDUAL_LICENSE_MANDATORY");
      expect(result.clearanceStatus).toBe("HELD_FOR_LICENSE");
      expect(
        result.auditNotes.some((n) => n.includes("Customs clearance hold")),
      ).toBe(true);
    });

    it("should apply Note 3 Cryptography Exemption for mass-market hardware", () => {
      const item: ExportConsignmentItem = {
        itemSku: "LAPTOP-CORP-01",
        description: "Commercial Ultrabook Laptop with TPM 2.0",
        hsCode: "84713000",
        eccnCode: "5A002",
        hasCryptoMassMarketExemption: true,
        valueEur: 1200,
        quantity: 10,
      };

      const endUser: EndUserContext = {
        consigneeName: "Global Trade S.A.",
        destinationCountryIso: "MX",
        isMilitaryOrDefenseEndUser: false,
        statedEndUse: "Corporate office work",
      };

      const result = engine.evaluateItem(item, endUser);

      expect(result.isControlledDualUse).toBe(false);
      expect(result.licenseRequirement).toBe("NO_LICENSE_REQUIRED");
      expect(result.clearanceStatus).toBe("CLEARED");
      expect(
        result.auditNotes.some((n) =>
          n.includes("Note 3 Cryptography Exemption"),
        ),
      ).toBe(true);
    });
  });

  describe("Catch-All Clause & Arms Embargo Sanctions", () => {
    it("should trigger Catch-All mandatory license when unlisted goods go to military end-user", () => {
      const item: ExportConsignmentItem = {
        itemSku: "COMM-CABLE-05",
        description: "High-spec industrial optic cabling (unlisted)",
        hsCode: "85447000",
        valueEur: 8000,
        quantity: 50,
      };

      const endUser: EndUserContext = {
        consigneeName: "Ministry of Defense Logistics Base",
        destinationCountryIso: "IN",
        isMilitaryOrDefenseEndUser: true,
        statedEndUse: "Naval communication command infrastructure",
      };

      const result = engine.evaluateItem(item, endUser);

      expect(result.isControlledDualUse).toBe(false);
      expect(result.catchAllTriggered).toBe(true);
      expect(result.licenseRequirement).toBe("INDIVIDUAL_LICENSE_MANDATORY");
      expect(result.clearanceStatus).toBe("HELD_FOR_LICENSE");
    });

    it("should block consignment to arms embargoed destination (Russia / Iran)", () => {
      const item: ExportConsignmentItem = {
        itemSku: "CHIP-MICRO-01",
        description: "Semiconductor controller",
        hsCode: "85423190",
        eccnCode: "3A001",
        valueEur: 20000,
        quantity: 500,
      };

      const endUser: EndUserContext = {
        consigneeName: "Volga Tech OOO",
        destinationCountryIso: "RU",
        isMilitaryOrDefenseEndUser: false,
        statedEndUse: "Industrial robotics manufacturing",
      };

      const result = engine.evaluateItem(item, endUser);

      expect(result.licenseRequirement).toBe("PROHIBITED_SANCTIONED");
      expect(result.clearanceStatus).toBe("BLOCKED_SANCTION");
      expect(result.auditNotes.some((n) => n.includes("arms embargo"))).toBe(
        true,
      );
    });
  });

  describe("Consignment Audit Aggregation", () => {
    it("should compile overall gate status for mixed consignment", () => {
      const items: ExportConsignmentItem[] = [
        {
          itemSku: "ITEM-A",
          description: "General Screws",
          hsCode: "73181500",
          valueEur: 500,
          quantity: 1000,
        },
        {
          itemSku: "ITEM-B",
          description: "Inertial Gyro",
          hsCode: "90142000",
          eccnCode: "7A003",
          valueEur: 30000,
          quantity: 1,
        },
      ];

      const endUser: EndUserContext = {
        consigneeName: "Latin Aviation SpA",
        destinationCountryIso: "CL",
        isMilitaryOrDefenseEndUser: false,
        statedEndUse: "Commercial helicopter overhaul",
      };

      const audit = engine.auditConsignment("EXP-2026-901", items, endUser);

      expect(audit.totalItemsCount).toBe(2);
      expect(audit.controlledItemsCount).toBe(1);
      expect(audit.overallGateStatus).toBe("HOLD_LICENSE_REQUIRED");
      expect(
        audit.complianceDirectives.some((d) =>
          d.includes("CUSTOMS EXPORT HOLD"),
        ),
      ).toBe(true);
    });
  });
});
