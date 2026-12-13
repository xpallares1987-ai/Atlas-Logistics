/**
 * @file customs-cbam-release.integration.test.ts
 * @description Scoped SQLite WAL + Fastify integration tests for ADR 0086
 * Customs & EU CBAM Automated Duty Accrual & Cargo Release Cohesion.
 * Strictly creates and cleans up `test_adr86_*` records without touching
 * canonical seed fixtures (`sh_demo_01`).
 * @module @atlas/tests/customs-cbam-release-integration
 * @see {@link docs/adr/0086-customs-cbam-duty-accrual-and-cargo-release-cohesion.md}
 */

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/middleware/auth.js", () => ({
  authMiddleware: vi.fn(
    async (req: { headers?: Record<string, unknown>; user?: unknown }) => {
      const orgHeader = req.headers?.["x-organization-id"];
      if (typeof orgHeader === "string" && orgHeader.trim()) {
        req.user = {
          id: "test_adr86_user",
          role: "CUSTOMS_BROKER",
          companyId: orgHeader.trim(),
        };
      } else {
        req.user = {
          id: "test_adr86_admin",
          role: "ADMIN",
          companyId: "test_adr86_comp",
        };
      }
    },
  ),
  requireRole: vi.fn(() => async () => {}),
}));

import app from "../src/app.js";
import { db } from "../src/db/index.js";
import {
  cbamDeclarationLines,
  cbamDeclarations,
  cbamGoodsCatalog,
} from "../src/db/schema/cbam.js";
import { addresses, companies } from "../src/db/schema/core.js";
import {
  customsClearances,
  customsClearanceShipments,
  customsDisbursements,
} from "../src/db/schema/customs_brokerage.js";
import { costs } from "../src/db/schema/finance.js";
import { shipments } from "../src/db/schema/operations.js";

const SUFFIX = `${Date.now().toString(36)}`;
const COMP_ID = `test_adr86_comp_${SUFFIX}`;
const ADDR_ID = `test_adr86_addr_${SUFFIX}`;
const SHIPMENT_ID = `test_adr86_sh_${SUFFIX}`;
const CLEARANCE_ID = `test_adr86_clr_${SUFFIX}`;
const LINK_ID = `test_adr86_lnk_${SUFFIX}`;
const DISB_ID = `test_adr86_disb_${SUFFIX}`;
const CBAM_CAT_ID = `test_adr86_cat_${SUFFIX}`;
const CBAM_DECL_ID = `test_adr86_cdecl_${SUFFIX}`;
const CBAM_LINE_ID = `test_adr86_cline_${SUFFIX}`;
const TEST_CN_CODE = `7299 ${SUFFIX.slice(-4)
  .replace(/[^0-9]/g, "1")
  .padEnd(4, "0")}`;

describe("ADR 0086 Customs & EU CBAM Release Routes Integration", () => {
  beforeAll(async () => {
    await app.ready();
    const now = new Date();

    await db.insert(companies).values({
      id: COMP_ID,
      name: "Atlas Test Importer GmbH",
      creditHoldStatus: "CLEAR",
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(addresses).values({
      id: ADDR_ID,
      companyId: COMP_ID,
      addressType: "CBA",
      companyName: "Atlas Test Customs Broker",
      street1: "Moll de Barcelona 1",
      zipCode: "08039",
      city: "Barcelona",
      country: "ES",
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(shipments).values({
      id: SHIPMENT_ID,
      companyId: COMP_ID,
      status: "IN_TRANSIT",
      trackingNumber: `TRK-ADR86-${SUFFIX}`,
      origin: "Istanbul, TR",
      destination: "Barcelona, ES",
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(cbamGoodsCatalog).values({
      id: CBAM_CAT_ID,
      cnCode: TEST_CN_CODE,
      sector: "IRON_STEEL",
      description: "Test Hot-Rolled Steel Coils",
      isComplexGood: false,
      defaultDirectEmissionFactor: 1.85,
      defaultIndirectEmissionFactor: 0.25,
    });

    await db.insert(customsClearances).values({
      id: CLEARANCE_ID,
      clearanceNumber: `DUA-ADR86-${SUFFIX}`,
      mrn: `26ESADR86${SUFFIX.slice(-9).toUpperCase()}`,
      procedureType: "IMPORT_4000",
      customsOfficeCode: "ES000801",
      importerCompanyId: COMP_ID,
      declarantAddressId: ADDR_ID,
      taricCode: `${TEST_CN_CODE.replace(/\s+/g, "")}00`,
      goodsDescription: "Test Hot-Rolled Steel Coils",
      originCountryCode: "TR",
      grossMassKg: 21000,
      netMassKg: 20000,
      customsValueEur: 40000,
      dutyTariffRatePercent: 2.5,
      assessedDutyAmountEur: 1000.0,
      importVatRatePercent: 21.0,
      assessedVatAmountEur: 210.0,
      totalDisbursementEur: 1210.0,
      routingChannel: "GREEN",
      status: "LEVANTE_RELEASED",
      isCbamApplicable: true,
    });

    await db.insert(customsClearanceShipments).values({
      id: LINK_ID,
      clearanceId: CLEARANCE_ID,
      shipmentId: SHIPMENT_ID,
      allocatedNetMassKg: 20000,
      proratedDutyEur: 1000.0,
      proratedVatEur: 210.0,
      proratedDisbursementEur: 1210.0,
    });

    await db.insert(customsDisbursements).values({
      id: DISB_ID,
      clearanceId: CLEARANCE_ID,
      shipmentId: SHIPMENT_ID,
      disbursementType: "IMPORT_DUTY",
      officialVoucherNumber: `031-ADR86-${SUFFIX}`,
      incurredCostAmountEur: 1000.0,
      billedRevenueAmountEur: 1000.0,
      markupAmountEur: 0.0,
      isZeroMarkupValidated: true,
      apInvoiceReference: `AP-ADR86-${SUFFIX}`,
    });
  });

  afterAll(async () => {
    await db.delete(costs).where(eq(costs.shipmentId, SHIPMENT_ID));
    await db
      .delete(cbamDeclarationLines)
      .where(eq(cbamDeclarationLines.id, CBAM_LINE_ID));
    await db
      .delete(cbamDeclarations)
      .where(eq(cbamDeclarations.id, CBAM_DECL_ID));
    await db
      .delete(cbamGoodsCatalog)
      .where(eq(cbamGoodsCatalog.id, CBAM_CAT_ID));
    await db
      .delete(customsDisbursements)
      .where(eq(customsDisbursements.id, DISB_ID));
    await db
      .delete(customsClearanceShipments)
      .where(eq(customsClearanceShipments.id, LINK_ID));
    await db
      .delete(customsClearances)
      .where(eq(customsClearances.id, CLEARANCE_ID));
    await db.delete(shipments).where(eq(shipments.id, SHIPMENT_ID));
    await db.delete(addresses).where(eq(addresses.id, ADDR_ID));
    await db.delete(companies).where(eq(companies.id, COMP_ID));
    await app.close();
  });

  it("blocks cargo release with 409 when CBAM Annex I CN matches but CBAM declaration line is missing", async () => {
    const getRes = await app.inject({
      method: "GET",
      url: `/api/customs/release-readiness/${SHIPMENT_ID}`,
    });

    expect(getRes.statusCode).toBe(200);
    const body = getRes.json();
    expect(body.assessment.overallStatus).toBe("BLOCKED");
    expect(body.assessment.canAuthorizeRelease).toBe(false);
    expect(body.assessment.blockingCodes).toContain("CBAM_DECLARATION_MISSING");

    const postRes = await app.inject({
      method: "POST",
      url: `/api/customs/release-readiness/${SHIPMENT_ID}/authorize-release`,
    });
    expect(postRes.statusCode).toBe(409);
    expect(postRes.json().code).toBe("CARGO_RELEASE_BLOCKED");
  });

  it("authorizes release and idempotently posts CUSTOMS_DUTY + CBAM_LIABILITY costs once CBAM line is verified", async () => {
    await db.insert(cbamDeclarations).values({
      id: CBAM_DECL_ID,
      declarationNumber: `CBAM-ADR86-${SUFFIX}`,
      reportingPeriod: "2026-Q4",
      declarantVat: "ESB99999999",
      declarantName: "Atlas Test Broker",
      importerVat: "ESB88888888",
      importerName: "Atlas Test Importer GmbH",
      totalGrossMassTonnes: 21,
      totalNetMassTonnes: 20,
      totalDirectEmissionsTco2e: 37,
      totalIndirectEmissionsTco2e: 5,
      totalEmbeddedEmissionsTco2e: 42,
      euEtsBenchmarkPriceEur: 85.5,
      grossCarbonLiabilityEur: 3591,
      carbonPricePaidForeignEur: 0,
      netCarbonLiabilityEur: 3591,
      status: "VALIDATED",
    });

    await db.insert(cbamDeclarationLines).values({
      id: CBAM_LINE_ID,
      declarationId: CBAM_DECL_ID,
      shipmentId: SHIPMENT_ID,
      duaNumber: `DUA-ADR86-${SUFFIX}`,
      duaBox33HsCode: `${TEST_CN_CODE.replace(/\s+/g, "")}00`,
      goodDescription: "Test Hot-Rolled Steel Coils",
      originCountry: "TR",
      netWeightTonnes: 20,
      useDefaultFactors: true,
      directEmissionsTco2e: 37,
      indirectEmissionsTco2e: 5,
      precursorEmissionsTco2e: 0,
      totalLineEmissionsTco2e: 42,
      lineGrossLiabilityEur: 3591,
      lineNetLiabilityEur: 3591,
    });

    const firstPost = await app.inject({
      method: "POST",
      url: `/api/customs/release-readiness/${SHIPMENT_ID}/authorize-release`,
    });

    expect(firstPost.statusCode).toBe(200);
    const firstBody = firstPost.json();
    expect(firstBody.authorized).toBe(true);
    expect(firstBody.postedCostIds).toHaveLength(2);
    expect(firstBody.skippedExistingCostIds).toHaveLength(0);

    // Re-calling authorize-release must be strictly idempotent (zero duplicate cost rows)
    const secondPost = await app.inject({
      method: "POST",
      url: `/api/customs/release-readiness/${SHIPMENT_ID}/authorize-release`,
    });

    expect(secondPost.statusCode).toBe(200);
    const secondBody = secondPost.json();
    expect(secondBody.postedCostIds).toHaveLength(0);
    expect(secondBody.skippedExistingCostIds).toHaveLength(2);

    const persistedCosts = await db
      .select()
      .from(costs)
      .where(eq(costs.shipmentId, SHIPMENT_ID));
    expect(persistedCosts).toHaveLength(2);
    expect(persistedCosts.map((c) => c.costCategory).sort()).toEqual([
      "CBAM_LIABILITY",
      "CUSTOMS_DUTY",
    ]);
  });
});
