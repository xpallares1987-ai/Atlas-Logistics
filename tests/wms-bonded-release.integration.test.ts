/**
 * @file wms-bonded-release.integration.test.ts
 * @description Scoped SQLite WAL + Fastify integration tests for ADR 0088
 * WMS/CFS Bonded Warehouse Release -> ADR 0086 Customs Release Gate,
 * Guarantee Credit Restoration, and 3PL Storage Billing Accruals.
 * Strictly creates and cleans up `test_adr88_*` rows.
 * @module @atlas/tests/wms-bonded-release-integration
 * @see {@link docs/adr/0088-wms-bonded-release-customs-gate-and-3pl-storage-billing.md}
 */

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/middleware/auth.js", () => ({
  authMiddleware: vi.fn(
    async (req: { headers?: Record<string, unknown>; user?: unknown }) => {
      const orgHeader = req.headers?.["x-organization-id"];
      if (typeof orgHeader === "string" && orgHeader.trim()) {
        req.user = {
          id: "test_adr88_user",
          role: "WAREHOUSE_MANAGER",
          companyId: orgHeader.trim(),
        };
      } else {
        req.user = {
          id: "test_adr88_admin",
          role: "ADMIN",
          companyId: "test_adr88_comp",
        };
      }
    },
  ),
  requireRole: vi.fn(() => async () => {}),
}));

import app from "../src/app.js";
import { db } from "../src/db/index.js";
import { addresses, companies } from "../src/db/schema/core.js";
import {
  customsClearances,
  customsClearanceShipments,
} from "../src/db/schema/customs_brokerage.js";
import {
  customsDischargeDeclarations,
  customsFacilities,
  customsGuarantees,
  customsInventoryLots,
  customsStockLedgerEntries,
} from "../src/db/schema/customs_warehouse.js";
import { costs } from "../src/db/schema/finance.js";
import { shipments } from "../src/db/schema/operations.js";

const SUFFIX = `${Date.now().toString(36)}`;
const COMP_ID = `test_adr88_comp_${SUFFIX}`;
const ADDR_ID = `test_adr88_addr_${SUFFIX}`;
const SH_ID = `test_adr88_sh_${SUFFIX}`;
const CLR_ID = `test_adr88_clr_${SUFFIX}`;
const LNK_ID = `test_adr88_lnk_${SUFFIX}`;
const FAC_ID = `test_adr88_fac_${SUFFIX}`;
const GRN_ID = `test_adr88_grn_${SUFFIX}`;
const LOT_ID = `test_adr88_lot_${SUFFIX}`;

describe("ADR 0088 WMS Bonded Warehouse Release Integration", () => {
  beforeAll(async () => {
    await app.ready();
    const now = new Date();
    const nowIso = now.toISOString();
    const tenDaysAgoIso = new Date(
      now.getTime() - 10 * 24 * 60 * 60 * 1000,
    ).toISOString();

    await db.insert(companies).values({
      id: COMP_ID,
      name: "Atlas Test Bonded Importer SL",
      creditHoldStatus: "CLEAR",
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(addresses).values({
      id: ADDR_ID,
      companyId: COMP_ID,
      addressType: "CBA",
      companyName: "Atlas Test Bonded Broker",
      street1: "ZAL Port 12",
      zipCode: "08040",
      city: "Barcelona",
      country: "ES",
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(shipments).values({
      id: SH_ID,
      companyId: COMP_ID,
      status: "IN_TRANSIT",
      trackingNumber: `TRK-ADR88-${SUFFIX}`,
      origin: "Shanghai, CN",
      destination: "Barcelona, ES",
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(customsFacilities).values({
      id: FAC_ID,
      addressId: ADDR_ID,
      facilityCode: `ES-DA-T88-${SUFFIX}`,
      name: "Atlas Test Bonded DA",
      facilityType: "CUSTOMS_WAREHOUSE_DA",
      customsAuthorityAuthorizationRef: `ES-AEAT-T88-${SUFFIX}`,
      managingOperatorName: "Atlas Test Operator",
      locationAddress: "ZAL Port 12",
      city: "Barcelona",
      countryCode: "ES",
      totalPalletCapacity: 500,
      occupiedPallets: 100,
      totalVolumeM3: 1200,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    await db.insert(customsGuarantees).values({
      id: GRN_ID,
      guaranteeReferenceNumber: `GRN-T88-${SUFFIX}`,
      customsOfficeCode: "ES000801",
      guarantorFinancialInstitution: "Atlas Test Bank",
      totalGuaranteeAmountEur: 100000,
      committedSuspendedDebtEur: 10000,
      availableCreditEur: 90000,
      validFromDate: "2026-01-01",
      expiryDate: "2027-12-31",
      status: "ACTIVE",
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    await db.insert(customsInventoryLots).values({
      id: LOT_ID,
      lotNumber: `LOT-T88-${SUFFIX}`,
      facilityId: FAC_ID,
      guaranteeId: GRN_ID,
      inclusionDvdNumber: `DVD-T88-${SUFFIX}`,
      inclusionDuaMrn: `26ES000801T88${SUFFIX.slice(-5).toUpperCase()}`,
      customsRegimeCode: "7100",
      ownerCompanyName: "Atlas Test Bonded Importer SL",
      ownerTaxIdEori: "ESB00088000",
      taricCommodityCode: "8504409090", // Non-CBAM electronics
      goodsDescription: "Power Inverters",
      originCountryCode: "CN",
      initialPackageCount: 40,
      currentPackageCount: 40,
      initialGrossMassKg: 8000,
      currentGrossMassKg: 8000,
      initialNetMassKg: 7600,
      currentNetMassKg: 7600,
      customsValueEur: 40000,
      dutyTariffRatePercent: 5.0,
      importVatRatePercent: 21.0,
      suspendedDutyAmountEur: 2000,
      suspendedVatAmountEur: 8000,
      totalSuspendedDebtEur: 10000,
      inclusionDate: tenDaysAgoIso,
      status: "ACTIVE",
      responsibleCustomsAgent: "Atlas Test Officer",
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  });

  afterAll(async () => {
    await db.delete(costs).where(eq(costs.shipmentId, SH_ID));
    await db
      .delete(customsDischargeDeclarations)
      .where(eq(customsDischargeDeclarations.lotId, LOT_ID));
    await db
      .delete(customsStockLedgerEntries)
      .where(eq(customsStockLedgerEntries.lotId, LOT_ID));
    await db
      .delete(customsInventoryLots)
      .where(eq(customsInventoryLots.id, LOT_ID));
    await db.delete(customsGuarantees).where(eq(customsGuarantees.id, GRN_ID));
    await db.delete(customsFacilities).where(eq(customsFacilities.id, FAC_ID));
    await db
      .delete(customsClearanceShipments)
      .where(eq(customsClearanceShipments.id, LNK_ID));
    await db.delete(customsClearances).where(eq(customsClearances.id, CLR_ID));
    await db.delete(shipments).where(eq(shipments.id, SH_ID));
    await db.delete(addresses).where(eq(addresses.id, ADDR_ID));
    await db.delete(companies).where(eq(companies.id, COMP_ID));
    await app.close();
  });

  it("blocks 4071 free-circulation discharge with 409 when ADR 0086 customs clearance is missing", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/customs-warehouse/bonded-release/${LOT_ID}/authorize-discharge`,
      payload: {
        shipmentId: SH_ID,
        dischargeRegime: "4071",
        requestedPackages: 20,
        destinationConsigneeName: "Atlas Test Receiver",
        destinationCountryCode: "ES",
      },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("BONDED_RELEASE_BLOCKED");
    expect(res.json().assessment.blockingCodes).toContain(
      "CUSTOMS_CBAM_BLOCKED",
    );
  });

  it("authorizes 4071 discharge once ADR 0086 Levante is released, restoring guarantee credit and accruing WMS_STORAGE + CFS_HANDLING", async () => {
    // Link a LEVANTE_RELEASED non-CBAM clearance to satisfy ADR 0086
    await db.insert(customsClearances).values({
      id: CLR_ID,
      clearanceNumber: `DUA-T88-${SUFFIX}`,
      mrn: `26ES88CLR${SUFFIX.slice(-9).toUpperCase()}`,
      procedureType: "IMPORT_4000",
      customsOfficeCode: "ES000801",
      importerCompanyId: COMP_ID,
      declarantAddressId: ADDR_ID,
      taricCode: "8504409090",
      goodsDescription: "Power Inverters",
      originCountryCode: "CN",
      grossMassKg: 8000,
      netMassKg: 7600,
      customsValueEur: 40000,
      assessedDutyAmountEur: 2000,
      assessedVatAmountEur: 8000,
      totalDisbursementEur: 10000,
      routingChannel: "GREEN",
      status: "LEVANTE_RELEASED",
      isCbamApplicable: false,
    });

    await db.insert(customsClearanceShipments).values({
      id: LNK_ID,
      clearanceId: CLR_ID,
      shipmentId: SH_ID,
      allocatedNetMassKg: 7600,
      proratedDutyEur: 2000,
      proratedVatEur: 8000,
      proratedDisbursementEur: 10000,
    });

    const res = await app.inject({
      method: "POST",
      url: `/api/customs-warehouse/bonded-release/${LOT_ID}/authorize-discharge`,
      payload: {
        shipmentId: SH_ID,
        dischargeRegime: "4071",
        requestedPackages: 20, // 50% partial discharge
        destinationConsigneeName: "Atlas Test Receiver",
        destinationCountryCode: "ES",
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.releasedGuaranteeCreditEur).toBe(5000);
    expect(body.postedCostIds).toHaveLength(2);

    // Verify lot balance updated to 20 & PARTIALLY_DISCHARGED
    const [updatedLot] = await db
      .select()
      .from(customsInventoryLots)
      .where(eq(customsInventoryLots.id, LOT_ID));
    expect(updatedLot.currentPackageCount).toBe(20);
    expect(updatedLot.status).toBe("PARTIALLY_DISCHARGED");

    // Verify guarantee credit restored from 90,000 -> 95,000
    const [updatedGrn] = await db
      .select()
      .from(customsGuarantees)
      .where(eq(customsGuarantees.id, GRN_ID));
    expect(updatedGrn.availableCreditEur).toBe(95000);
    expect(updatedGrn.committedSuspendedDebtEur).toBe(5000);

    // Verify WMS_STORAGE and CFS_HANDLING posted in costs
    const persistedCosts = await db
      .select()
      .from(costs)
      .where(eq(costs.shipmentId, SH_ID));
    expect(persistedCosts.map((c) => c.costCategory).sort()).toEqual([
      "CFS_HANDLING",
      "WMS_STORAGE",
    ]);
  });
});
