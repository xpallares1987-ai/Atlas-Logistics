/**
 * @file cbam-definitive-settlement.integration.test.ts
 * @description Scoped SQLite WAL + Fastify integration tests for ADR 0090
 * EU CBAM Definitive Quarterly Reconciliation, Shortfall NCA Quote, and
 * Atomic FIFO Certificate Surrender with Art. 8 Verifier SHA-256 Seal.
 * Strictly creates and cleans up `test_adr90_*` rows.
 * @module @atlas/tests/cbam-definitive-settlement-integration
 * @see {@link docs/adr/0090-cbam-definitive-quarterly-reconciliation-fifo-surrender.md}
 */

import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/middleware/auth.js", () => ({
  authMiddleware: vi.fn(
    async (req: { headers?: Record<string, unknown>; user?: unknown }) => {
      req.user = {
        id: "test_adr90_admin",
        role: "ADMIN",
        companyId: "c-1",
      };
    },
  ),
  requireRole: vi.fn(() => async () => {}),
}));

import app from "../src/app.js";
import { db } from "../src/db/index.js";
import {
  cbamCertificateInventory,
  cbamCertificateSurrenders,
  cbamDeclarationLines,
  cbamDeclarations,
} from "../src/db/schema/cbam.js";

const SUFFIX = `${Date.now().toString(36)}`;
const TENANT_ID = `test_adr90_tenant_${SUFFIX}`;
const DECL_ID = `test_adr90_decl_${SUFFIX}`;
const LINE_ID = `test_adr90_line_${SUFFIX}`;
const LOT1_ID = `test_adr90_lot1_${SUFFIX}`;
const LOT2_ID = `test_adr90_lot2_${SUFFIX}`;

describe("ADR 0090 CBAM Definitive Settlement & FIFO Surrender Integration", () => {
  beforeAll(async () => {
    await app.ready();

    await db.insert(cbamDeclarations).values({
      id: DECL_ID,
      declarationNumber: `CBAM-T90-${SUFFIX}`,
      reportingPeriod: "2026-Q4",
      declarantVat: "ESB90000001",
      declarantName: "Atlas Test Declarant",
      importerVat: "ESB90000002",
      importerName: "Atlas Test Steel Importer SL",
      totalGrossMassTonnes: 105,
      totalNetMassTonnes: 100,
      totalDirectEmissionsTco2e: 185,
      totalIndirectEmissionsTco2e: 30,
      totalEmbeddedEmissionsTco2e: 185,
      euEtsBenchmarkPriceEur: 85,
      grossCarbonLiabilityEur: 15725,
      carbonPricePaidForeignEur: 0,
      netCarbonLiabilityEur: 15725,
      status: "VALIDATED",
    });

    await db.insert(cbamDeclarationLines).values({
      id: LINE_ID,
      declarationId: DECL_ID,
      duaBox33HsCode: "7208 38 00",
      goodDescription: "Hot-Rolled Steel Coils",
      originCountry: "TR",
      netWeightTonnes: 100,
      useDefaultFactors: false,
      directEmissionsTco2e: 185,
      indirectEmissionsTco2e: 30,
      precursorEmissionsTco2e: 0,
      totalLineEmissionsTco2e: 185,
      lineGrossLiabilityEur: 15725,
      lineNetLiabilityEur: 15725,
    });

    // Seed only 100 certs initially (shortfall of 85)
    await db.insert(cbamCertificateInventory).values({
      id: LOT1_ID,
      tenantId: TENANT_ID,
      lotReference: `LOT1-T90-${SUFFIX}`,
      purchaseDate: "2026-09-01",
      ncaRegistryAccountId: "ES-CBAM-TEST-90",
      quantityPurchased: 100,
      quantitySurrendered: 0,
      quantityAvailable: 100,
      unitPriceEur: 80,
      unitPriceScaled: 80000000,
      totalCostEur: 8000,
      totalCostScaled: 8000000000,
      status: "ACTIVE",
    });
  });

  afterAll(async () => {
    await db
      .delete(cbamCertificateSurrenders)
      .where(eq(cbamCertificateSurrenders.declarationId, DECL_ID));
    await db
      .delete(cbamCertificateInventory)
      .where(inArray(cbamCertificateInventory.id, [LOT1_ID, LOT2_ID]));
    await db
      .delete(cbamDeclarationLines)
      .where(eq(cbamDeclarationLines.id, LINE_ID));
    await db.delete(cbamDeclarations).where(eq(cbamDeclarations.id, DECL_ID));
    await app.close();
  });

  it("blocks surrender with 409 CBAM_CERTIFICATE_SHORTFALL and returns NCA purchase quote when inventory is short", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/cbam/definitive-settlement/${DECL_ID}/execute`,
      payload: {
        tenantId: TENANT_ID,
        verifierName: "ENAC Test Verifier",
        verifierAccreditationNumber: "ENAC-045/V-012",
        verificationReportId: "VER-T90-001",
      },
    });

    expect(res.statusCode).toBe(409);
    const body = res.json();
    expect(body.code).toBe("CBAM_CERTIFICATE_SHORTFALL");
    expect(body.assessment.shortfallCertificates).toBe(85);
    expect(body.assessment.ncaPurchaseQuoteCents).toBeGreaterThan(0);
  });

  it("atomically deducts FIFO lots, seals SHA-256 surrender, and blocks duplicate surrender once inventory covers requirement", async () => {
    // Purchase second lot (100 certs, newer date)
    await db.insert(cbamCertificateInventory).values({
      id: LOT2_ID,
      tenantId: TENANT_ID,
      lotReference: `LOT2-T90-${SUFFIX}`,
      purchaseDate: "2026-10-15",
      ncaRegistryAccountId: "ES-CBAM-TEST-90",
      quantityPurchased: 100,
      quantitySurrendered: 0,
      quantityAvailable: 100,
      unitPriceEur: 90,
      unitPriceScaled: 90000000,
      totalCostEur: 9000,
      totalCostScaled: 9000000000,
      status: "ACTIVE",
    });

    const execRes = await app.inject({
      method: "POST",
      url: `/api/cbam/definitive-settlement/${DECL_ID}/execute`,
      payload: {
        tenantId: TENANT_ID,
        verifierName: "ENAC Test Verifier",
        verifierAccreditationNumber: "ENAC-045/V-012",
        verificationReportId: "VER-T90-001",
      },
    });

    expect(execRes.statusCode).toBe(200);
    const execBody = execRes.json();
    expect(execBody.totalCertificatesSurrendered).toBe(185);
    expect(execBody.totalCostEur).toBe(15650);
    expect(execBody.surrenderPayloadHashSha256).toHaveLength(64);

    // Verify FIFO deduction: LOT1 EXHAUSTED (0), LOT2 ACTIVE (15)
    const [lot1] = await db
      .select()
      .from(cbamCertificateInventory)
      .where(eq(cbamCertificateInventory.id, LOT1_ID));
    const [lot2] = await db
      .select()
      .from(cbamCertificateInventory)
      .where(eq(cbamCertificateInventory.id, LOT2_ID));
    expect(lot1.status).toBe("EXHAUSTED");
    expect(lot1.quantityAvailable).toBe(0);
    expect(lot2.status).toBe("ACTIVE");
    expect(lot2.quantityAvailable).toBe(15);

    // Verify declaration transitioned to CERTIFICATES_SURRENDERED
    const [decl] = await db
      .select()
      .from(cbamDeclarations)
      .where(eq(cbamDeclarations.id, DECL_ID));
    expect(decl.status).toBe("CERTIFICATES_SURRENDERED");

    // Re-executing must return 409 ALREADY_SURRENDERED
    const replayRes = await app.inject({
      method: "POST",
      url: `/api/cbam/definitive-settlement/${DECL_ID}/execute`,
      payload: {
        tenantId: TENANT_ID,
        verifierName: "ENAC Test Verifier",
        verifierAccreditationNumber: "ENAC-045/V-012",
        verificationReportId: "VER-T90-001",
      },
    });
    expect(replayRes.statusCode).toBe(409);
    expect(replayRes.json().code).toBe("ALREADY_SURRENDERED");
  });
});
