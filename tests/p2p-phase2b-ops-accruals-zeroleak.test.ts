/**
 * @file p2p-phase2b-ops-accruals-zeroleak.test.ts
 * @description Integration suite for ADR 0083 Phase 2B (`P2P-2B`): idempotent Demurrage &
 * Detention safe-draft accruals (`demurrage.accrued`), FMC dispute outbox emission
 * (`demurrage.dispute_opened`), WMS/CFS/LCL operational accruals (`warehouse.cargo_received`,
 * `warehouse.cfs_stuffed`), Portal PO projection subscription, and strict Zero-Leak redaction
 * on Customer Portal endpoints.
 * @module @atlas/tests/p2p-phase2b-ops-accruals-zeroleak
 * @see {@link docs/adr/0083-procure-to-pay-financial-closure-and-execution-cohesion.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import app from "../src/app.js";
import { db } from "../src/db/index.js";
import { companies } from "../src/db/schema/core.js";
import {
  cargoItems,
  shipmentContainers,
  shipments,
} from "../src/db/schema/operations.js";
import { costs, invoices } from "../src/db/schema/finance.js";
import {
  containers,
  demurrageAccruals,
  equipmentLifecycle,
} from "../src/db/schema/containers.js";
import {
  demurrageDisputes,
  demurrageInvoices,
} from "../src/db/schema/index.js";
import { scmOutboxMessages } from "../src/db/schema/scm_foundation.js";
import { getJWTConfig } from "../src/config/jwt.js";
import { getOperatorCompanyId } from "../src/lib/tenancy/index.js";
import { bootstrapOperationalSubscribers } from "../src/scm/kernel/bootstrap-subscribers.js";
import { PORTAL_PROJECTION_EVENT_TYPES } from "../src/services/lifecycle/portal-projection.subscriber.js";

function signToken(payload: {
  id: string;
  email: string;
  role: string;
  companyId: string;
}): string {
  return jwt.sign(payload, getJWTConfig().secret, { expiresIn: "1h" });
}

function makeValidIsoContainer(ownerPrefix: string, serial6: string): string {
  const letters = "0123456789A BCDEFGHIJK LMNOPQRSTU VWXYZ";
  const base = `${ownerPrefix}U${serial6}`;
  let sum = 0;
  for (let i = 0; i < base.length; i++) {
    const ch = base[i];
    const val = /\d/.test(ch) ? Number(ch) : letters.indexOf(ch);
    sum += val * 2 ** i;
  }
  const checkDigit = (sum % 11) % 10;
  return `${base}${checkDigit}`;
}

describe("ADR 0083 Phase 2B — Demurrage & WMS/CFS/LCL Accruals + Zero-Leak Portal", () => {
  const suffix = crypto.randomBytes(4).toString("hex");
  const serial6 = String(Math.floor(100000 + Math.random() * 800000));
  const validContainerNo = makeValidIsoContainer("MSK", serial6);

  const companyA = `comp_p2p2b_a_${suffix}`;
  const vendorCompanyId = `comp_p2p2b_vend_${suffix}`;
  const shipmentId = `shp_p2p2b_${suffix}`;
  const apInvoiceId = `inv_ap_p2p2b_${suffix}`;
  const apInvoiceNumber = `AP-P2P2B-${suffix.toUpperCase()}`;
  const demInvId = `dinv_p2p2b_${suffix}`;
  const lclMasterContainerId = `cnt_lcl_p2p2b_${suffix}`;
  const lclCargoItemId = `cargo_lcl_p2p2b_${suffix}`;

  let operatorOperationsToken: string;
  let tenantACustomerToken: string;
  let createdDisputeId: string | null = null;

  beforeAll(async () => {
    bootstrapOperationalSubscribers();
    const now = new Date();
    const operatorCo = getOperatorCompanyId();

    await db
      .insert(companies)
      .values([
        { id: companyA, name: "P2P2B Importer Alpha" },
        { id: vendorCompanyId, name: "Secret Carrier Vendor AP" },
      ])
      .onConflictDoNothing();

    await db
      .insert(shipments)
      .values({
        id: shipmentId,
        trackingNumber: `TRKP2P2B${suffix.toUpperCase()}`,
        status: "In Transit",
        origin: "CNSHA",
        destination: "ESBCN",
        companyId: companyA,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(invoices)
      .values({
        id: apInvoiceId,
        invoiceNumber: apInvoiceNumber,
        type: "AP",
        shipmentId,
        companyId: vendorCompanyId,
        amountCents: 185_000,
        expectedAccrualCents: 180_000,
        varianceCents: 5_000,
        matchStatus: "MATCHED_PENDING_APPROVAL",
        currency: "EUR",
        status: "Draft",
        dueDate: new Date(now.getTime() + 30 * 86_400_000),
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(demurrageInvoices)
      .values({
        id: demInvId,
        shipmentId,
        invoiceNumber: `DD-INV-${suffix.toUpperCase()}`,
        containerNumber: validContainerNo,
        carrierScac: "MAEU",
        carrierName: "Maersk Line",
        billOfLading: `MAEU-${suffix.toUpperCase()}`,
        pod: "ESBCN",
        terminalName: "BEST Hutchison Barcelona",
        freeDaysGranted: 4,
        dailyRateUsd: 275,
        totalInvoicedUsd: 1100,
        status: "ISSUED",
      })
      .onConflictDoNothing();

    await db
      .insert(shipmentContainers)
      .values({
        id: lclMasterContainerId,
        shipmentId,
        containerNumber: validContainerNo,
        containerType: "40HC",
        sealNumber: "SL-884422",
      })
      .onConflictDoNothing();

    await db
      .insert(cargoItems)
      .values({
        id: lclCargoItemId,
        shipmentId,
        containerId: null,
        label: "euro-pallet",
        color: "#3b82f6",
        width: 1.2,
        height: 1.4,
        depth: 0.8,
        weight: 450,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    operatorOperationsToken = signToken({
      id: `usr_op_ops_2b_${suffix}`,
      email: `ops-2b-${suffix}@atlas.com`,
      role: "OPERATIONS",
      companyId: operatorCo,
    });
    tenantACustomerToken = signToken({
      id: `usr_tenA_cust_2b_${suffix}`,
      email: `cust-2b-${suffix}@importer.com`,
      role: "CUSTOMER",
      companyId: companyA,
    });

    await app.ready();
  });

  afterAll(async () => {
    if (createdDisputeId) {
      await db
        .delete(demurrageDisputes)
        .where(eq(demurrageDisputes.id, createdDisputeId));
    }
    await db
      .delete(demurrageInvoices)
      .where(eq(demurrageInvoices.id, demInvId));
    await db
      .delete(demurrageAccruals)
      .where(eq(demurrageAccruals.containerNumber, validContainerNo));
    await db
      .delete(equipmentLifecycle)
      .where(eq(equipmentLifecycle.containerNumber, validContainerNo));
    await db
      .delete(containers)
      .where(eq(containers.containerNumber, validContainerNo));
    await db.delete(cargoItems).where(eq(cargoItems.id, lclCargoItemId));
    await db
      .delete(shipmentContainers)
      .where(eq(shipmentContainers.id, lclMasterContainerId));
    await db.delete(costs).where(eq(costs.shipmentId, shipmentId));
    await db.delete(invoices).where(eq(invoices.id, apInvoiceId));
    await db.delete(shipments).where(eq(shipments.id, shipmentId));
    await db
      .delete(companies)
      .where(inArray(companies.id, [companyA, vendorCompanyId]));
  });

  it("persists idempotent Demurrage accruals and emits demurrage.accrued & demurrage.dispute_opened", async () => {
    const evRes = await app.inject({
      method: "POST",
      url: "/api/operations/demurrage/events",
      headers: { authorization: `Bearer ${operatorOperationsToken}` },
      payload: {
        shipmentId,
        containerNumber: validContainerNo,
        eventType: "DISCHARGED",
        eventTimestamp: new Date("2026-12-01T08:00:00.000Z").toISOString(),
        reportedBy: "TERMINAL_EDI",
      },
    });
    expect(evRes.statusCode).toBe(201);

    const run1 = await app.inject({
      method: "POST",
      url: "/api/operations/demurrage/run-accruals",
      headers: { authorization: `Bearer ${operatorOperationsToken}` },
      payload: { asOfDate: "2026-12-12" },
    });
    expect(run1.statusCode).toBe(200);

    const run2 = await app.inject({
      method: "POST",
      url: "/api/operations/demurrage/run-accruals",
      headers: { authorization: `Bearer ${operatorOperationsToken}` },
      payload: { asOfDate: "2026-12-12" },
    });
    expect(run2.statusCode).toBe(200);

    const ddCosts = await db
      .select()
      .from(costs)
      .where(
        and(
          eq(costs.shipmentId, shipmentId),
          eq(costs.sourceType, "DEMURRAGE_ALERT"),
        ),
      );
    expect(ddCosts.length).toBe(1);
    expect(ddCosts[0].costCategory).toBe("DEMURRAGE");
    expect(ddCosts[0].sourceEntityId).toBe(
      `${validContainerNo}:DEMURRAGE:2026-12-12`,
    );

    const ddEvents = await db
      .select()
      .from(scmOutboxMessages)
      .where(
        and(
          eq(scmOutboxMessages.aggregateId, shipmentId),
          eq(scmOutboxMessages.eventType, "demurrage.accrued"),
        ),
      );
    expect(ddEvents.length).toBe(1);

    const dispRes = await app.inject({
      method: "POST",
      url: "/api/demurrage-dispute/dispute",
      headers: { authorization: `Bearer ${operatorOperationsToken}` },
      payload: {
        invoiceId: demInvId,
        disputedAmountUsd: 550,
        revisedPayableUsd: 550,
        fmcRuleClause: "46 CFR § 541.5(b) — Terminal Gate Closure",
      },
    });
    expect(dispRes.statusCode).toBe(201);
    createdDisputeId = dispRes.json().dispute.id;

    const dispEvents = await db
      .select()
      .from(scmOutboxMessages)
      .where(
        and(
          eq(scmOutboxMessages.aggregateId, createdDisputeId!),
          eq(scmOutboxMessages.eventType, "demurrage.dispute_opened"),
        ),
      );
    expect(dispEvents.length).toBe(1);
  });

  it("persists idempotent WMS_STORAGE & CFS_HANDLING accruals and emits warehouse.* outbox events", async () => {
    const deconPayload = {
      shipmentId,
      dryRun: false,
      containerNumber: validContainerNo,
      mblNumber: `MBL-P2P2B-${suffix.toUpperCase()}`,
      vesselName: "MSC BARCELONA",
      inboundDockDoor: "DOCK-04",
      manifestItems: [
        {
          hblNumber: `HBL-P2P2B-${suffix.toUpperCase()}`,
          shipperName: "Shanghai Electronics Ltd",
          consigneeName: "P2P2B Importer Alpha",
          destinationPostalCode: "08039",
          destinationCity: "Barcelona",
          destinationCountry: "ES",
          manifestedPieceCount: 4,
          manifestedGrossWeightKg: 1800,
          manifestedVolumeCbm: 6.5,
          commodityDescription: "Industrial Sensors",
          customsHold: "NONE" as const,
        },
      ],
      actualsList: [],
    };

    const wms1 = await app.inject({
      method: "POST",
      url: "/api/operations/crossdock-cfs/plan-deconsolidation",
      headers: { authorization: `Bearer ${operatorOperationsToken}` },
      payload: deconPayload,
    });
    expect(wms1.statusCode).toBe(200);
    expect(wms1.json()._wmsAccrual?.persisted).toBe(true);
    expect(wms1.json()._wmsAccrual?.idempotent).toBe(false);

    const wms2 = await app.inject({
      method: "POST",
      url: "/api/operations/crossdock-cfs/plan-deconsolidation",
      headers: { authorization: `Bearer ${operatorOperationsToken}` },
      payload: deconPayload,
    });
    expect(wms2.statusCode).toBe(200);
    expect(wms2.json()._wmsAccrual?.idempotent).toBe(true);

    const lcl1 = await app.inject({
      method: "POST",
      url: "/api/operations/lcl/consolidate",
      headers: { authorization: `Bearer ${operatorOperationsToken}` },
      payload: {
        masterContainerId: lclMasterContainerId,
        assignedCargoIds: [lclCargoItemId],
      },
    });
    expect(lcl1.statusCode).toBe(200);
    expect(lcl1.json().cfsAccruals?.length).toBe(1);
    expect(lcl1.json().cfsAccruals[0].idempotent).toBe(false);

    const lcl2 = await app.inject({
      method: "POST",
      url: "/api/operations/lcl/consolidate",
      headers: { authorization: `Bearer ${operatorOperationsToken}` },
      payload: {
        masterContainerId: lclMasterContainerId,
        assignedCargoIds: [lclCargoItemId],
      },
    });
    expect(lcl2.statusCode).toBe(200);
    expect(lcl2.json().cfsAccruals[0].idempotent).toBe(true);

    const wmsCfsCosts = await db
      .select()
      .from(costs)
      .where(
        and(eq(costs.shipmentId, shipmentId), eq(costs.sourceType, "WMS_CFS")),
      );
    expect(wmsCfsCosts.length).toBe(2);
    expect(wmsCfsCosts.map((c) => c.costCategory).sort()).toEqual([
      "CFS_HANDLING",
      "WMS_STORAGE",
    ]);

    const wmsEvents = await db
      .select()
      .from(scmOutboxMessages)
      .where(eq(scmOutboxMessages.aggregateId, shipmentId));
    expect(
      wmsEvents.some((e) => e.eventType === "warehouse.cargo_received"),
    ).toBe(true);
    expect(wmsEvents.some((e) => e.eventType === "warehouse.cfs_stuffed")).toBe(
      true,
    );
  });

  it("enforces strict Zero-Leak redaction on Customer Portal after D&D, WMS/CFS, and AP accruals", async () => {
    expect(PORTAL_PROJECTION_EVENT_TYPES).toContain("demurrage.accrued");
    expect(PORTAL_PROJECTION_EVENT_TYPES).toContain("demurrage.dispute_opened");
    expect(PORTAL_PROJECTION_EVENT_TYPES).toContain("warehouse.cargo_received");
    expect(PORTAL_PROJECTION_EVENT_TYPES).toContain("warehouse.cfs_stuffed");

    const portalRes = await app.inject({
      method: "GET",
      url: "/api/tracking/my-shipments",
      headers: { authorization: `Bearer ${tenantACustomerToken}` },
    });
    expect(portalRes.statusCode).toBe(200);

    const rawText = JSON.stringify(portalRes.json());
    expect(rawText).toContain(`TRKP2P2B${suffix.toUpperCase()}`);

    expect(rawText).not.toContain(apInvoiceNumber);
    expect(rawText).not.toContain("DEMURRAGE_ALERT");
    expect(rawText).not.toContain("WMS_STORAGE");
    expect(rawText).not.toContain("CFS_HANDLING");
    expect(rawText).not.toContain("varianceCents");
    expect(rawText).not.toContain("expectedAccrualCents");
    expect(rawText).not.toContain("dailyRate");
    expect(rawText).not.toContain("reconciledApInvoiceId");
    expect(rawText).not.toContain("Secret Carrier Vendor AP");
  });
});
