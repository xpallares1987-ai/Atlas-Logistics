/**
 * @file adr0084-carrier-telemetry-cohesion.test.ts
 * @description Unit and integration verification suite for ADR 0084 (Carrier Tracking,
 * EDI/DCSA Webhooks & Autonomous ETA-Slip Cohesion):
 * - Pure classifiers (`evaluateEtaSlip`, `mapCarrierEventToEquipmentMilestone`).
 * - DCSA 3.0 HMAC webhook (`POST /api/dcsa/v3/events`) -> `carrier.milestone.ingested` on
 *   `outboxBus`, automatic ISO 6346 Demurrage free-time clock start (`DISCHARGED`), and
 *   strict replay idempotency.
 * - AIS webhook lookup by `trackingNumber` (`POST /api/tracking/webhook/ais`) + autonomous
 *   ETA-slip detection (`>= 48h` CRITICAL blocking exception + `shipment.eta_slipped`).
 * - EDI 315/214 milestone ingestion -> `carrier.milestone.ingested` on `outboxBus`.
 * - `GET /api/shipments/:id/carrier-telemetry` cross-tenant `403` + Zero-Leak redaction
 *   for `CUSTOMER` callers (zero daily rates / accrued fees / internal triage flags).
 * @module @atlas/tests/adr0084-carrier-telemetry-cohesion
 * @see {@link docs/adr/0084-carrier-tracking-edi-dcsa-webhooks-and-eta-slip-cohesion.md}
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import app from "../src/app.js";
import { db } from "../src/db/index.js";
import { companies } from "../src/db/schema/core.js";
import { shipments } from "../src/db/schema/operations.js";
import { shipmentEventLogs } from "../src/db/schema/audit.js";
import {
  dcsaEventSubscriptions,
  dcsaEventsLog,
} from "../src/db/schema/dcsa.js";
import { ediStatusMilestones } from "../src/db/schema/edi_reconciliation.js";
import { containers, equipmentLifecycle } from "../src/db/schema/containers.js";
import { scmOperationalExceptionsV2 } from "../src/db/schema/scm_operational_intelligence_sqlite.js";
import { scmOutboxMessages } from "../src/db/schema/scm_foundation.js";
import { getJWTConfig } from "../src/config/jwt.js";
import { getOperatorCompanyId } from "../src/lib/tenancy/index.js";
import { bootstrapOperationalSubscribers } from "../src/scm/kernel/bootstrap-subscribers.js";
import { DcsaHubService } from "../src/services/dcsa/dcsa-hub.service.js";
import { EdiReconciliationService } from "../src/services/edi/edi-reconciliation.service.js";
import {
  evaluateEtaSlip,
  mapCarrierEventToEquipmentMilestone,
} from "../src/services/lifecycle/carrier-telemetry-ingestion.service.js";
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

describe("ADR 0084 — Carrier Tracking, EDI/DCSA Webhooks & Autonomous ETA-Slip Cohesion", () => {
  const suffix = crypto.randomBytes(4).toString("hex");
  const serial6 = String(Math.floor(100000 + Math.random() * 800000));
  const validContainerNo = makeValidIsoContainer("MSK", serial6);

  const companyA = `comp_ct84_a_${suffix}`;
  const companyB = `comp_ct84_b_${suffix}`;
  const shipmentId = `shp_ct84_${suffix}`;
  const trackingNumber = `TRKCT84${suffix.toUpperCase()}`;
  const dcsaCarrierCode = `M84${suffix.slice(0, 4).toUpperCase()}`;
  const dcsaSubId = `dcsa_sub_84_${suffix}`;
  const dcsaSecret = `dcsa_secret_${suffix}_super_secure`;
  const dcsaDiscEventId = `dcsa_disc_${suffix}`;
  const aisSecret = `ais_secret_${suffix}_verified`;

  let prevAisSecret: string | undefined;
  let operatorOpsToken: string;
  let tenantBOpsToken: string;
  let tenantACustomerToken: string;

  const createdEdiMilestoneIds: string[] = [];

  beforeAll(async () => {
    bootstrapOperationalSubscribers();
    prevAisSecret = process.env.AIS_WEBHOOK_SECRET;
    process.env.AIS_WEBHOOK_SECRET = aisSecret;

    const now = new Date();
    const operatorCo = getOperatorCompanyId();

    await db
      .insert(companies)
      .values([
        { id: companyA, name: "ADR 0084 Importer Alpha" },
        { id: companyB, name: "ADR 0084 Importer Beta" },
      ])
      .onConflictDoNothing();

    await db
      .insert(shipments)
      .values({
        id: shipmentId,
        trackingNumber,
        status: "IN_TRANSIT",
        origin: "CNSHA",
        destination: "ESBCN",
        vesselName: "MAERSK HORIZON",
        voyageNumber: `V84-${suffix.toUpperCase()}`,
        companyId: companyA,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(dcsaEventSubscriptions)
      .values({
        subscriptionId: dcsaSubId,
        carrierCode: dcsaCarrierCode,
        callbackUrl: "https://atlas.example/api/dcsa/v3/events",
        secretToken: dcsaSecret,
        status: "ACTIVE",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    operatorOpsToken = signToken({
      id: `usr_ct84_ops_${suffix}`,
      email: `ops-84-${suffix}@atlas.com`,
      role: "OPERATIONS",
      companyId: operatorCo,
    });
    tenantBOpsToken = signToken({
      id: `usr_ct84_tenb_${suffix}`,
      email: `ops-b-${suffix}@other.com`,
      role: "OPERATIONS",
      companyId: companyB,
    });
    tenantACustomerToken = signToken({
      id: `usr_ct84_cust_${suffix}`,
      email: `cust-84-${suffix}@importer.com`,
      role: "CUSTOMER",
      companyId: companyA,
    });

    await app.ready();
  });

  afterAll(async () => {
    if (prevAisSecret === undefined) {
      delete process.env.AIS_WEBHOOK_SECRET;
    } else {
      process.env.AIS_WEBHOOK_SECRET = prevAisSecret;
    }

    if (createdEdiMilestoneIds.length > 0) {
      await db
        .delete(ediStatusMilestones)
        .where(inArray(ediStatusMilestones.id, createdEdiMilestoneIds));
    }
    await db
      .delete(dcsaEventsLog)
      .where(eq(dcsaEventsLog.scmLinkedShipmentId, shipmentId));
    await db
      .delete(dcsaEventSubscriptions)
      .where(eq(dcsaEventSubscriptions.subscriptionId, dcsaSubId));
    await db
      .delete(equipmentLifecycle)
      .where(eq(equipmentLifecycle.containerNumber, validContainerNo));
    await db
      .delete(containers)
      .where(eq(containers.containerNumber, validContainerNo));
    await db
      .delete(scmOperationalExceptionsV2)
      .where(eq(scmOperationalExceptionsV2.shipmentId, shipmentId));
    await db
      .delete(shipmentEventLogs)
      .where(eq(shipmentEventLogs.shipmentId, shipmentId));
    await db.delete(shipments).where(eq(shipments.id, shipmentId));
    await db
      .delete(companies)
      .where(inArray(companies.id, [companyA, companyB]));
  });

  it("classifies ETA-slip severity thresholds and canonical DCSA/EDI equipment codes accurately", () => {
    expect(mapCarrierEventToEquipmentMilestone("DISC")).toBe("DISCHARGED");
    expect(mapCarrierEventToEquipmentMilestone("UV")).toBe("DISCHARGED");
    expect(mapCarrierEventToEquipmentMilestone("GTOT")).toBe("GATE_OUT_LADEN");
    expect(mapCarrierEventToEquipmentMilestone("OA")).toBe("GATE_OUT_LADEN");
    expect(mapCarrierEventToEquipmentMilestone("MTY")).toBe("GATE_IN_EMPTY");
    expect(mapCarrierEventToEquipmentMilestone("ARRI")).toBeNull();

    const minor = evaluateEtaSlip({
      baselineEta: "2026-12-15T10:00:00.000Z",
      newEta: "2026-12-15T18:00:00.000Z",
    });
    expect(minor.slipHours).toBe(8);
    expect(minor.exceededThreshold).toBe(false);
    expect(minor.severity).toBe("NONE");

    const major = evaluateEtaSlip({
      baselineEta: "2026-12-15T10:00:00.000Z",
      newEta: "2026-12-16T10:00:00.000Z",
    });
    expect(major.slipHours).toBe(24);
    expect(major.exceededThreshold).toBe(true);
    expect(major.severity).toBe("MAJOR");
    expect(major.isBlocking).toBe(false);

    const critical = evaluateEtaSlip({ delayHours: 72 });
    expect(critical.slipHours).toBe(72);
    expect(critical.exceededThreshold).toBe(true);
    expect(critical.severity).toBe("CRITICAL");
    expect(critical.isBlocking).toBe(true);
  });

  it("bridges signed DCSA 3.0 DISC webhook onto outboxBus and auto-starts Demurrage free-time clock idempotently", async () => {
    const payloadObj = {
      eventId: dcsaDiscEventId,
      eventType: "EQUIPMENT",
      eventClassifierCode: "ACT",
      eventDateTime: "2026-12-02T09:00:00.000Z",
      eventTypeCode: "DISC",
      carrierBookingReference: trackingNumber,
      equipmentReference: validContainerNo,
      location: { unLocationCode: "ESBCN", locationName: "Barcelona" },
      vessel: { vesselName: "MAERSK HORIZON" },
      carrierVoyageNumber: `V84-${suffix.toUpperCase()}`,
    };
    const rawBody = JSON.stringify(payloadObj);
    const sig = DcsaHubService.generateHmacSignature(rawBody, dcsaSecret);

    const res1 = await app.inject({
      method: "POST",
      url: "/api/dcsa/v3/events",
      headers: {
        "content-type": "application/json",
        "x-carrier-code": dcsaCarrierCode,
        "x-dcsa-signature": sig,
      },
      payload: rawBody,
    });
    expect(res1.statusCode).toBe(201);
    expect(res1.json().data.shipmentLinked).toBe(shipmentId);

    // Replay same webhook -> idempotent duplicate, no double events
    const res2 = await app.inject({
      method: "POST",
      url: "/api/dcsa/v3/events",
      headers: {
        "content-type": "application/json",
        "x-carrier-code": dcsaCarrierCode,
        "x-dcsa-signature": sig,
      },
      payload: rawBody,
    });
    expect(res2.statusCode).toBe(201);
    expect(res2.json().data.duplicate).toBe(true);

    // Verify Demurrage equipment_lifecycle clock started automatically
    const equipEvents = await db
      .select()
      .from(equipmentLifecycle)
      .where(eq(equipmentLifecycle.containerNumber, validContainerNo));
    expect(equipEvents.length).toBe(1);
    expect(equipEvents[0].eventType).toBe("DISCHARGED");

    // Verify canonical carrier.milestone.ingested emitted once on outboxBus
    const outboxEvents = await db
      .select()
      .from(scmOutboxMessages)
      .where(
        and(
          eq(scmOutboxMessages.aggregateId, shipmentId),
          eq(scmOutboxMessages.eventType, "carrier.milestone.ingested"),
        ),
      );
    expect(outboxEvents.length).toBe(1);
  });

  it("resolves AIS webhook by trackingNumber and escalates >=48h ETA slip to blocking exception + shipment.eta_slipped", async () => {
    // 1. Initial AIS update establishes baseline ETA
    const ais1 = await app.inject({
      method: "POST",
      url: "/api/tracking/webhook/ais",
      headers: { "x-api-key": aisSecret },
      payload: {
        trackingNumber,
        imoNumber: "9778810",
        latitude: 36.14,
        longitude: -5.35,
        status: "IN_TRANSIT",
        eta: "2026-12-15T12:00:00.000Z",
      },
    });
    expect(ais1.statusCode).toBe(200);

    // 2. Subsequent AIS update slips ETA by +60h -> triggers CRITICAL blocking exception + shipment.eta_slipped
    const ais2 = await app.inject({
      method: "POST",
      url: "/api/tracking/webhook/ais",
      headers: { "x-api-key": aisSecret },
      payload: {
        trackingNumber,
        imoNumber: "9778810",
        latitude: 37.5,
        longitude: -2.1,
        status: "IN_TRANSIT",
        eta: "2026-12-18T00:00:00.000Z",
      },
    });
    expect(ais2.statusCode).toBe(200);

    const slipEvents = await db
      .select()
      .from(scmOutboxMessages)
      .where(
        and(
          eq(scmOutboxMessages.aggregateId, shipmentId),
          eq(scmOutboxMessages.eventType, "shipment.eta_slipped"),
        ),
      );
    expect(slipEvents.length).toBeGreaterThanOrEqual(1);
    const slipPayload = JSON.parse(slipEvents[0].payloadJson) as {
      slipHours: number;
      severity: string;
      isBlocking: boolean;
    };
    expect(slipPayload.slipHours).toBe(60);
    expect(slipPayload.severity).toBe("CRITICAL");
    expect(slipPayload.isBlocking).toBe(true);

    const excRows = await db
      .select()
      .from(scmOperationalExceptionsV2)
      .where(eq(scmOperationalExceptionsV2.shipmentId, shipmentId));
    const etaExc = excRows.find((e) => e.title.includes("ETA Slip"));
    expect(etaExc).toBeDefined();
    expect(Boolean(etaExc!.isBlocking)).toBe(true);
    expect(etaExc!.severity).toBe("CRITICAL");
  });

  it("publishes EDI 315/214 milestone onto outboxBus and serves Zero-Leak GET /api/shipments/:id/carrier-telemetry", async () => {
    const ediSvc = new EdiReconciliationService();
    const ediRes = await ediSvc.ingestMilestone({
      shipmentId,
      bookingReference: trackingNumber,
      containerNumber: validContainerNo,
      carrierScac: "MAEU",
      transactionSet: "315_OCEAN",
      statusCode: "VA",
      milestoneName: "VESSEL_ARRIVED",
      eventTimestamp: "2026-12-01T18:00:00.000Z",
      locationUnlocode: "ESBCN",
      vesselName: "MAERSK HORIZON",
    });
    createdEdiMilestoneIds.push(ediRes.milestone.id);

    // Portal projection subscribes to new carrier events
    expect(PORTAL_PROJECTION_EVENT_TYPES).toContain(
      "carrier.milestone.ingested",
    );
    expect(PORTAL_PROJECTION_EVENT_TYPES).toContain("shipment.eta_slipped");

    // Cross-tenant caller refused (403)
    const crossTenant = await app.inject({
      method: "GET",
      url: `/api/shipments/${shipmentId}/carrier-telemetry`,
      headers: { authorization: `Bearer ${tenantBOpsToken}` },
    });
    expect(crossTenant.statusCode).toBe(403);

    // Internal OPERATIONS sees DCSA + EDI + AIS events, active ETA slip, and Demurrage clock fees
    const opsRes = await app.inject({
      method: "GET",
      url: `/api/shipments/${shipmentId}/carrier-telemetry`,
      headers: { authorization: `Bearer ${operatorOpsToken}` },
    });
    expect(opsRes.statusCode).toBe(200);
    const opsBody = opsRes.json();
    expect(opsBody.hasActiveEtaSlip).toBe(true);
    expect(opsBody.latestEtaSlipHours).toBe(60);
    expect(
      opsBody.events.some((e: { source: string }) => e.source === "DCSA"),
    ).toBe(true);
    expect(
      opsBody.events.some((e: { source: string }) => e.source === "EDI"),
    ).toBe(true);
    expect(
      opsBody.events.some((e: { source: string }) => e.source === "AIS"),
    ).toBe(true);
    expect(opsBody.containerClocks.length).toBe(1);
    expect(opsBody.containerClocks[0].demurrageStarted).toBe(true);
    expect(typeof opsBody.containerClocks[0].estimatedDemurrageFee).toBe(
      "number",
    );

    // External CUSTOMER receives sanitized Zero-Leak response (ZERO fee/rate/triage fields)
    const custRes = await app.inject({
      method: "GET",
      url: `/api/shipments/${shipmentId}/carrier-telemetry`,
      headers: { authorization: `Bearer ${tenantACustomerToken}` },
    });
    expect(custRes.statusCode).toBe(200);
    const custBody = custRes.json();
    expect(custBody.hasActiveEtaSlip).toBe(true);
    expect(custBody.containerClocks[0].estimatedDemurrageFee).toBeUndefined();
    expect(custBody.containerClocks[0].estimatedDetentionFee).toBeUndefined();
    expect(custBody.containerClocks[0].currency).toBeUndefined();
    expect(JSON.stringify(custBody)).not.toContain("estimatedDemurrageFee");
    expect(JSON.stringify(custBody)).not.toContain("isBlocking");
  });
});
