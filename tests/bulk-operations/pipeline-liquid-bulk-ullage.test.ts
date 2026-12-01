/**
 * @file pipeline-liquid-bulk-ullage.test.ts
 * @description Unit tests for PipelineLiquidBulkUllageEngine (ADR 0069).
 * Tests API MPMS dip calculation, ASTM D1250 Volume Correction Factor (VCF),
 * Gross Standard Volume (GSV @ 15°C), and ±0.5% statutory transit loss tolerance limits.
 * @module @atlas/scm/engines/pipeline-liquid-bulk-ullage.test
 * @see {@link docs/adr/0069-autonomous-pipeline-liquid-bulk-ullage-engine.md}
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  PipelineLiquidBulkUllageEngine,
  type BondedShoreTank,
  type TankDipReading,
} from "../../src/scm/engines/pipeline-liquid-bulk-ullage.engine.js";

describe("PipelineLiquidBulkUllageEngine", () => {
  let engine: PipelineLiquidBulkUllageEngine;

  const testTank: BondedShoreTank = {
    tankId: "TK-101",
    terminalCode: "ESBCN",
    customsBondedWarehouseCode: "ESA080001BOND",
    commodityGroup: "DIESEL_GASOIL",
    tankHeightMm: 15000,
    maxCapacityM3: 5000,
    strappingLitersPerMm: 333.333,
    currentObservedDepthMm: 10000,
    currentObservedTempC: 25.0,
    currentFreeWaterDepthMm: 50,
  };

  beforeEach(() => {
    engine = new PipelineLiquidBulkUllageEngine([testTank]);
  });

  describe("ASTM D1250 Volume Correction Factor (VCF / Table 54B)", () => {
    it("should return VCF = 1.00000 when observed temperature is exactly 15.0°C", () => {
      const vcf = engine.calculateVcf(840.0, 15.0, "DIESEL_GASOIL");
      expect(vcf).toBe(1.0);
    });

    it("should return VCF < 1.0 when observed temperature is above 15.0°C (thermal expansion)", () => {
      // At 25°C (+10°C delta), gasoil expands, so standard volume @ 15°C is smaller
      const vcf = engine.calculateVcf(840.0, 25.0, "DIESEL_GASOIL");
      expect(vcf).toBeLessThan(1.0);
      expect(vcf).toBeGreaterThan(0.98); // typically around 0.991
    });

    it("should return VCF > 1.0 when observed temperature is below 15.0°C (thermal contraction)", () => {
      // At 5°C (-10°C delta), gasoil contracts, so standard volume @ 15°C is larger
      const vcf = engine.calculateVcf(840.0, 5.0, "DIESEL_GASOIL");
      expect(vcf).toBeGreaterThan(1.0);
      expect(vcf).toBeLessThan(1.02);
    });
  });

  describe("Tank Dip Sounding & GSV Calculation", () => {
    it("should calculate correct TOV, GOV, GSV, and Mass in Air for shore tank reading", () => {
      const reading: TankDipReading = {
        tankId: "TK-101",
        soundingDepthMm: 10000,
        referenceHeightMm: 15000,
        freeWaterMm: 50, // 50 mm free water at bottom
        observedTempC: 22.5,
        densityAt15CKgM3: 840.0,
      };

      const result = engine.calculateTankGsv(reading, "DIESEL_GASOIL");

      expect(result.tovM3).toBeGreaterThan(3300);
      expect(result.freeWaterM3).toBeGreaterThan(15);
      expect(result.govM3).toBe(
        Math.round((result.tovM3 - result.freeWaterM3) * 1000) / 1000,
      );
      expect(result.vcf).toBeLessThan(1.0);
      expect(result.gsvM3).toBeLessThan(result.govM3);
      expect(result.massAirMetricTons).toBeLessThan(
        result.massVacuumMetricTons,
      );
    });
  });

  describe("Pipeline Batch Reconciliation & Statutory Loss Tolerance", () => {
    it("should approve batch within statutory tolerance limit (-0.3% loss)", () => {
      const recon = engine.reconcileBatch(
        "BATCH-2026-001",
        "CLH-ZARAGOZA-BCN",
        "DIESEL_GASOIL",
        10000, // Manifested 10,000 m3
        8400,
        9970, // Received 9,970 m3 (-0.3%)
        8374.8,
        0.5, // Tolerance ±0.5%
      );

      expect(recon.reconciliationStatus).toBe("WITHIN_TOLERANCE");
      expect(recon.variancePercent).toBe(-0.3);
      expect(recon.exciseDutyPayableEur).toBeUndefined();
      expect(recon.outboxAlertDirectives.length).toBe(0);
    });

    it("should flag EXCESS_LOSS_AUDIT and assess excise liability when loss exceeds -0.5%", () => {
      const recon = engine.reconcileBatch(
        "BATCH-2026-002",
        "REPSOL-TARRAGONA-PIPELINE",
        "GASOLINE",
        10000,
        7450,
        9880, // Received 9,880 m3 (-1.2% loss > 0.5%)
        7360.6,
        0.5,
      );

      expect(recon.reconciliationStatus).toBe("EXCESS_LOSS_AUDIT");
      expect(recon.variancePercent).toBe(-1.2);
      expect(recon.exciseDutyPayableEur).toBeGreaterThan(0);
      expect(
        recon.outboxAlertDirectives.some((d) =>
          d.includes("EXCESS LOSS DETECTED"),
        ),
      ).toBe(true);
      expect(
        recon.outboxAlertDirectives.some((d) =>
          d.includes("Excise Duty Penalty"),
        ),
      ).toBe(true);
    });
  });
});
