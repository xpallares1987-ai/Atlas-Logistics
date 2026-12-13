/**
 * @file cbam-definitive-settlement-engine.test.ts
 * @description Pure unit tests for ADR 0090 EU CBAM Definitive Quarterly
 * Reconciliation, 50 t/year De Minimis Guard, and Strict FIFO Certificate
 * Allocation Engine.
 * @module @atlas/tests/cbam-definitive-settlement-engine
 * @see {@link docs/adr/0090-cbam-definitive-quarterly-reconciliation-fifo-surrender.md}
 */

import { describe, expect, it } from "vitest";
import {
  evaluateCbamDefinitiveSettlement,
  type EvaluateCbamSettlementInput,
} from "../src/scm/engines/cbam-definitive-settlement.engine.js";

function makeBaseInput(
  overrides: Partial<EvaluateCbamSettlementInput> = {},
): EvaluateCbamSettlementInput {
  return {
    declarationId: "decl_unit_90",
    declarationNumber: "CBAM-2026-Q4-090",
    reportingPeriod: "2026-Q4",
    declarationStatus: "VALIDATED",
    eexBenchmarkPriceEur: 85,
    lines: [
      {
        id: "line_steel_1",
        duaBox33HsCode: "7208 38 00", // IRON_STEEL (Direct only per Annex II)
        netWeightTonnes: 100, // > 50 t -> not de minimis exempt
        directEmissionsTco2e: 185,
        indirectEmissionsTco2e: 40, // MUST be ignored for IRON_STEEL
        precursorEmissionsTco2e: 0,
        useDefaultFactors: false,
        foreignCarbonPricePerTco2e: 0,
      },
    ],
    inventoryLots: [
      {
        id: "lot_newer",
        lotReference: "LOT-2026-002",
        purchaseDate: "2026-10-15",
        quantityAvailable: 120,
        unitPriceEur: 90,
        status: "ACTIVE",
      },
      {
        id: "lot_older",
        lotReference: "LOT-2026-001",
        purchaseDate: "2026-09-01", // Oldest -> MUST be consumed first (FIFO)
        quantityAvailable: 100,
        unitPriceEur: 80,
        status: "ACTIVE",
      },
    ],
    ...overrides,
  };
}

describe("ADR 0090 CBAM Definitive Settlement & FIFO Engine", () => {
  it("allocates certificates in strict FIFO order (oldest purchaseDate first) and excludes indirect emissions for Iron & Steel", () => {
    const result = evaluateCbamDefinitiveSettlement(makeBaseInput());

    expect(result.verdict).toBe("READY_TO_SURRENDER");
    expect(result.canExecuteSurrender).toBe(true);
    expect(result.certificatesRequired).toBe(185);
    expect(result.shortfallCertificates).toBe(0);
    expect(result.fifoAllocations).toHaveLength(2);

    // Lot 1 (older) fully consumed: 100 * 80 = 8000 EUR (800000 cents)
    expect(result.fifoAllocations[0]).toMatchObject({
      lotId: "lot_older",
      quantityAllocated: 100,
      remainingAfterAllocation: 0,
      allocatedCostCents: 800000,
    });
    // Lot 2 (newer) partially consumed: 85 * 90 = 7650 EUR (765000 cents)
    expect(result.fifoAllocations[1]).toMatchObject({
      lotId: "lot_newer",
      quantityAllocated: 85,
      remainingAfterAllocation: 35,
      allocatedCostCents: 765000,
    });
    expect(result.totalFifoCostCents).toBe(1565000);
  });

  it("blocks with SHORTFALL_BLOCKED and calculates exact NCA purchase quote when FIFO inventory is short", () => {
    const result = evaluateCbamDefinitiveSettlement(
      makeBaseInput({
        inventoryLots: [
          {
            id: "lot_small",
            lotReference: "LOT-SMALL",
            purchaseDate: "2026-09-01",
            quantityAvailable: 100,
            unitPriceEur: 80,
            status: "ACTIVE",
          },
        ],
      }),
    );

    expect(result.verdict).toBe("SHORTFALL_BLOCKED");
    expect(result.canExecuteSurrender).toBe(false);
    expect(result.shortfallCertificates).toBe(85);
    // 85 certs * 85 EUR EEX = 7225 EUR = 722500 cents
    expect(result.ncaPurchaseQuoteCents).toBe(722500);
  });

  it("applies 50 t/year de minimis exemption for <=50 t Steel, but DISQUALIFIES Hydrogen (2804 10 00) even at 5 t", () => {
    const exempt = evaluateCbamDefinitiveSettlement(
      makeBaseInput({
        lines: [
          {
            id: "line_small_steel",
            duaBox33HsCode: "7208 38 00",
            netWeightTonnes: 45,
            directEmissionsTco2e: 80,
            indirectEmissionsTco2e: 0,
            precursorEmissionsTco2e: 0,
            useDefaultFactors: false,
            foreignCarbonPricePerTco2e: 0,
          },
        ],
        inventoryLots: [],
      }),
    );
    expect(exempt.verdict).toBe("DE_MINIMIS_EXEMPT");
    expect(exempt.canExecuteSurrender).toBe(true);
    expect(exempt.certificatesRequired).toBe(0);
    expect(exempt.deMinimis.exemptApplied).toBe(true);

    const hydrogen = evaluateCbamDefinitiveSettlement(
      makeBaseInput({
        lines: [
          {
            id: "line_h2",
            duaBox33HsCode: "2804 10 00", // HYDROGEN: NO 50 t/year de minimis!
            netWeightTonnes: 5,
            directEmissionsTco2e: 50,
            indirectEmissionsTco2e: 0,
            precursorEmissionsTco2e: 0,
            useDefaultFactors: false,
            foreignCarbonPricePerTco2e: 0,
          },
        ],
        inventoryLots: [],
      }),
    );
    expect(hydrogen.deMinimis.eligible).toBe(false);
    expect(hydrogen.deMinimis.disqualifyingSectors).toContain("HYDROGEN");
    expect(hydrogen.verdict).toBe("SHORTFALL_BLOCKED");
    expect(hydrogen.certificatesRequired).toBe(50);
  });

  it("returns ALREADY_SURRENDERED for declarations already settled", () => {
    const result = evaluateCbamDefinitiveSettlement(
      makeBaseInput({ declarationStatus: "CERTIFICATES_SURRENDERED" }),
    );
    expect(result.verdict).toBe("ALREADY_SURRENDERED");
    expect(result.canExecuteSurrender).toBe(false);
  });
});
