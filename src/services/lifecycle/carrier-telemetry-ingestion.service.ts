/**
 * @file carrier-telemetry-ingestion.service.ts
 * @description ADR 0084 Unified Carrier Telemetry Ingestion, Autonomous ETA-Slip Detector,
 * Demurrage Free-Time Clock Bridge, and Zero-Leak Shipment Carrier Telemetry Read Model.
 * Routes inbound DCSA 3.0, Carrier Track & Trace, EDI 315/214/IFTSTA, and AIS webhook
 * updates onto canonical `outboxBus` (`carrier.milestone.ingested`, `shipment.eta_slipped`),
 * triggers ISO 6346 Demurrage/Detention equipment clocks, and opens idempotent ETA-slip
 * exceptions when arrival slippage breaches operational thresholds (`>= 12h` / `>= 48h`).
 * @module @atlas/services/lifecycle/carrier-telemetry-ingestion
 * @see {@link docs/adr/0084-carrier-tracking-edi-dcsa-webhooks-and-eta-slip-cohesion.md}
 */

import crypto from "node:crypto";
import { and, desc, eq, or } from "drizzle-orm";
import { isValidIso6346 } from "@atlas/shared";
import { db } from "../../db/index.js";
import { locations } from "../../db/schema/core.js";
import { bookings, schedules, shipments } from "../../db/schema/operations.js";
import { shipmentEventLogs } from "../../db/schema/audit.js";
import { dcsaEventsLog } from "../../db/schema/dcsa.js";
import { ediStatusMilestones } from "../../db/schema/edi_reconciliation.js";
import {
  containers,
  type EquipmentEventType,
} from "../../db/schema/containers.js";
import { scmOperationalExceptionsV2 } from "../../db/schema/scm_operational_intelligence_sqlite.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import {
  DEFAULT_OPERATOR_ACTOR,
  type SecurityActorContext,
} from "../../scm/kernel/primitives.js";
import { DemurrageEngineService } from "../equipment/demurrage-engine.service.js";
import { sanitizeCustomerPortalAlert } from "./portal-projection.subscriber.js";
import { logger } from "../../config/logger.js";

// ============================================================================
// 1. CONSTANTS & CONTRACTS
// ============================================================================

export const DEFAULT_ETA_SLIP_THRESHOLD_HOURS = 12;
export const CRITICAL_ETA_SLIP_THRESHOLD_HOURS = 48;

export type CarrierTelemetrySource = "DCSA" | "EDI" | "AIS";

export interface CarrierMilestoneInput {
  source: CarrierTelemetrySource;
  sourceEventId: string;
  shipmentId?: string | null;
  trackingNumber?: string | null;
  bookingReference?: string | null;
  eventCode: string;
  statusLabel?: string | null;
  eventTimestamp?: string | Date | null;
  location?: string | null;
  containerNumber?: string | null;
  vesselName?: string | null;
  voyageNumber?: string | null;
  carrierCode?: string | null;
  estimatedArrival?: string | Date | null;
  delayHours?: number | null;
  disruptionReason?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  actor?: Partial<SecurityActorContext>;
}

export interface EtaSlipEvaluation {
  slipHours: number;
  exceededThreshold: boolean;
  severity: "CRITICAL" | "MAJOR" | "NONE";
  isBlocking: boolean;
  baselineEtaIso: string | null;
  newEtaIso: string | null;
}

export interface ProcessCarrierMilestoneResult {
  linked: boolean;
  duplicate: boolean;
  shipmentId: string | null;
  companyId: string | null;
  eventLogId: string | null;
  equipmentMilestone: EquipmentEventType | null;
  demurrageClockTriggered: boolean;
  etaSlip: EtaSlipEvaluation;
  etaSlipExceptionId: string | null;
}

export interface CarrierTelemetryEventItem {
  id: string;
  source: CarrierTelemetrySource;
  eventCode: string;
  summary: string;
  location: string | null;
  containerNumber: string | null;
  vesselName: string | null;
  eventTimestamp: string;
  isDisruption: boolean;
}

export interface CarrierContainerClockView {
  containerNumber: string;
  demurrageStarted: boolean;
  demurrageCompleted: boolean;
  demurrageDwellDays: number;
  demurrageFreeDays: number;
  demurrageBillableDays: number;
  detentionStarted: boolean;
  detentionCompleted: boolean;
  detentionDwellDays: number;
  detentionFreeDays: number;
  detentionBillableDays: number;
  /** Strictly omitted for external customer roles (Zero-Leak). */
  estimatedDemurrageFee?: number;
  /** Strictly omitted for external customer roles (Zero-Leak). */
  estimatedDetentionFee?: number;
  currency?: string;
}

export interface ShipmentCarrierTelemetryResponse {
  shipmentId: string;
  trackingNumber: string | null;
  status: string;
  origin: string | null;
  destination: string | null;
  vesselName: string | null;
  voyageNumber: string | null;
  currentCoordinates: { lat: number; lng: number } | null;
  scheduledArrivalIso: string | null;
  latestEtaIso: string | null;
  latestEtaSlipHours: number;
  hasActiveEtaSlip: boolean;
  events: CarrierTelemetryEventItem[];
  containerClocks: CarrierContainerClockView[];
  alerts: Array<{
    id: string;
    category: string;
    severity: string;
    status: string;
    message: string;
    isBlocking?: boolean;
    recordedAt: string;
  }>;
}

// ============================================================================
// 2. PURE CLASSIFIERS & ETA-SLIP MATH
// ============================================================================

const EQUIPMENT_CODE_MAP: Readonly<Record<string, EquipmentEventType>> = {
  DISC: "DISCHARGED",
  UV: "DISCHARGED",
  DISCHARGED: "DISCHARGED",
  UNLOADED_FROM_VESSEL: "DISCHARGED",
  GTOT: "GATE_OUT_LADEN",
  OA: "GATE_OUT_LADEN",
  GATE_OUT: "GATE_OUT_LADEN",
  GATE_OUT_FULL: "GATE_OUT_LADEN",
  GATE_OUT_LADEN: "GATE_OUT_LADEN",
  GTIN: "GATE_IN_LADEN",
  I: "GATE_IN_LADEN",
  GATE_IN: "GATE_IN_LADEN",
  GATE_IN_LADEN: "GATE_IN_LADEN",
  MTY: "GATE_IN_EMPTY",
  RD: "GATE_IN_EMPTY",
  EMPTY_RETURN: "GATE_IN_EMPTY",
  EMPTY_RETURNED: "GATE_IN_EMPTY",
  GATE_IN_EMPTY: "GATE_IN_EMPTY",
  EE: "GATE_OUT_EMPTY",
  GATE_OUT_EMPTY: "GATE_OUT_EMPTY",
};

/**
 * Maps DCSA / EDI 315 / AIS event codes into canonical ISO equipment lifecycle states
 * understood by `DemurrageEngineService`.
 */
export function mapCarrierEventToEquipmentMilestone(
  eventCode: string | null | undefined,
): EquipmentEventType | null {
  if (!eventCode) return null;
  const normalized = eventCode.trim().toUpperCase();
  return EQUIPMENT_CODE_MAP[normalized] ?? null;
}

function parseDateSafe(input: string | Date | null | undefined): Date | null {
  if (!input) return null;
  const d = input instanceof Date ? input : new Date(input);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Evaluates arrival slippage in hours against baseline ETA or explicit carrier `delayHours`.
 */
export function evaluateEtaSlip(params: {
  baselineEta?: Date | string | null;
  newEta?: Date | string | null;
  delayHours?: number | null;
  thresholdHours?: number;
  criticalHours?: number;
}): EtaSlipEvaluation {
  const threshold = params.thresholdHours ?? DEFAULT_ETA_SLIP_THRESHOLD_HOURS;
  const critical = params.criticalHours ?? CRITICAL_ETA_SLIP_THRESHOLD_HOURS;

  const baselineDate = parseDateSafe(params.baselineEta);
  const newEtaDate = parseDateSafe(params.newEta);

  let computedHours = 0;
  if (baselineDate && newEtaDate) {
    const diffMs = newEtaDate.getTime() - baselineDate.getTime();
    computedHours = Math.max(0, Math.round((diffMs / 3_600_000) * 10) / 10);
  }

  const explicitDelay =
    typeof params.delayHours === "number" && Number.isFinite(params.delayHours)
      ? Math.max(0, Math.round(params.delayHours * 10) / 10)
      : 0;

  const slipHours = Math.max(computedHours, explicitDelay);
  const exceededThreshold = slipHours >= threshold;
  const isBlocking = slipHours >= critical;
  const severity: "CRITICAL" | "MAJOR" | "NONE" = isBlocking
    ? "CRITICAL"
    : exceededThreshold
      ? "MAJOR"
      : "NONE";

  return {
    slipHours,
    exceededThreshold,
    severity,
    isBlocking,
    baselineEtaIso: baselineDate ? baselineDate.toISOString() : null,
    newEtaIso: newEtaDate ? newEtaDate.toISOString() : null,
  };
}

// ============================================================================
// 3. UNIFIED CARRIER MILESTONE INGESTION PIPELINE
// ============================================================================

async function resolveShipmentRow(input: CarrierMilestoneInput) {
  if (input.shipmentId) {
    const [byId] = await db
      .select()
      .from(shipments)
      .where(eq(shipments.id, input.shipmentId))
      .limit(1);
    if (byId) return byId;
  }

  const refCandidates = [input.trackingNumber, input.bookingReference]
    .map((r) => (r || "").trim())
    .filter((r) => r.length > 0);

  for (const ref of refCandidates) {
    const [byTrack] = await db
      .select()
      .from(shipments)
      .where(or(eq(shipments.trackingNumber, ref), eq(shipments.id, ref)))
      .limit(1);
    if (byTrack) return byTrack;

    const [byBooking] = await db
      .select({ shipmentId: bookings.shipmentId })
      .from(bookings)
      .where(eq(bookings.referenceNumber, ref))
      .limit(1);
    if (byBooking?.shipmentId) {
      const [linked] = await db
        .select()
        .from(shipments)
        .where(eq(shipments.id, byBooking.shipmentId))
        .limit(1);
      if (linked) return linked;
    }
  }

  return null;
}

/**
 * Canonical ADR 0084 carrier milestone ingestion pipeline shared by DCSA 3.0,
 * Carrier Track & Trace webhooks, EDI 315/214/IFTSTA, and AIS webhooks.
 */
export async function processCarrierMilestone(
  input: CarrierMilestoneInput,
): Promise<ProcessCarrierMilestoneResult> {
  const emptySlip: EtaSlipEvaluation = {
    slipHours: 0,
    exceededThreshold: false,
    severity: "NONE",
    isBlocking: false,
    baselineEtaIso: null,
    newEtaIso: null,
  };

  const shipment = await resolveShipmentRow(input);
  if (!shipment) {
    return {
      linked: false,
      duplicate: false,
      shipmentId: null,
      companyId: null,
      eventLogId: null,
      equipmentMilestone: null,
      demurrageClockTriggered: false,
      etaSlip: emptySlip,
      etaSlipExceptionId: null,
    };
  }

  // 1. Deterministic idempotent event log key
  const dedupeHash = crypto
    .createHash("sha256")
    .update(`${input.source}:${input.sourceEventId}:${shipment.id}`, "utf8")
    .digest("hex")
    .slice(0, 16);
  const eventLogId = `evt_ct_${dedupeHash}`;

  const [alreadyLogged] = await db
    .select({ id: shipmentEventLogs.id })
    .from(shipmentEventLogs)
    .where(eq(shipmentEventLogs.id, eventLogId))
    .limit(1);

  if (alreadyLogged) {
    return {
      linked: true,
      duplicate: true,
      shipmentId: shipment.id,
      companyId: shipment.companyId,
      eventLogId,
      equipmentMilestone: mapCarrierEventToEquipmentMilestone(input.eventCode),
      demurrageClockTriggered: false,
      etaSlip: emptySlip,
      etaSlipExceptionId: null,
    };
  }

  const eventTime = parseDateSafe(input.eventTimestamp) ?? new Date();
  const cleanEventCode = input.eventCode.trim().toUpperCase();
  const locationText =
    input.location?.trim() || shipment.destination || "EN_ROUTE";

  // 2. Resolve baseline ETA (schedule.arrivalDate -> prior ETA in shipment_event_logs)
  let baselineEta: Date | null = null;
  if (shipment.scheduleId) {
    const [sched] = await db
      .select({ arrivalDate: schedules.arrivalDate })
      .from(schedules)
      .where(eq(schedules.id, shipment.scheduleId))
      .limit(1);
    if (sched?.arrivalDate) {
      baselineEta = parseDateSafe(sched.arrivalDate);
    }
  }

  if (!baselineEta) {
    const priorLogs = await db
      .select({ status: shipmentEventLogs.status })
      .from(shipmentEventLogs)
      .where(eq(shipmentEventLogs.shipmentId, shipment.id))
      .orderBy(desc(shipmentEventLogs.recordedAt))
      .limit(10);

    for (const row of priorLogs) {
      const match = row.status?.match(/ETA:([^\s|]+)/i);
      if (match?.[1]) {
        const parsedPrior = parseDateSafe(match[1]);
        if (parsedPrior) {
          baselineEta = parsedPrior;
          break;
        }
      }
    }
  }

  const etaSlip = evaluateEtaSlip({
    baselineEta,
    newEta: input.estimatedArrival,
    delayHours: input.delayHours,
  });

  // 3. Persist canonical shipment_event_logs entry
  const etaToken = etaSlip.newEtaIso ? ` | ETA:${etaSlip.newEtaIso}` : "";
  const containerToken = input.containerNumber
    ? ` | Container:${input.containerNumber.trim().toUpperCase()}`
    : "";
  const slipToken = etaSlip.exceededThreshold
    ? ` | Slip:+${etaSlip.slipHours}h`
    : "";

  const statusLine = `[${input.source}:${cleanEventCode}] ${input.statusLabel || cleanEventCode}${containerToken}${etaToken}${slipToken}`;

  await db
    .insert(shipmentEventLogs)
    .values({
      id: eventLogId,
      shipmentId: shipment.id,
      status: statusLine,
      location: locationText,
      recordedAt: eventTime,
    })
    .onConflictDoNothing();

  // 4. Bridge ISO 6346 container milestone into Demurrage & Detention Free-Time Clock
  const equipmentMilestone =
    mapCarrierEventToEquipmentMilestone(cleanEventCode);
  let demurrageClockTriggered = false;
  const cleanContainer = input.containerNumber?.trim().toUpperCase() || null;

  if (equipmentMilestone && cleanContainer && isValidIso6346(cleanContainer)) {
    try {
      const [matchedLocation] = await db
        .select({ id: locations.id })
        .from(locations)
        .where(eq(locations.id, locationText))
        .limit(1);

      await DemurrageEngineService.recordEquipmentEvent({
        shipmentId: shipment.id,
        containerNumber: cleanContainer,
        eventType: equipmentMilestone,
        eventTimestamp: eventTime,
        locationId: matchedLocation?.id,
        reportedBy: `${input.source}_${input.carrierCode || "CARRIER"}`,
        notes: `Auto-bridged via ADR 0084 (${input.source} ${cleanEventCode} @ ${locationText})`,
        tenantId: shipment.companyId,
      });
      demurrageClockTriggered = true;
    } catch (equipErr: unknown) {
      logger.debug(
        {
          shipmentId: shipment.id,
          containerNumber: cleanContainer,
          equipmentMilestone,
          err: equipErr instanceof Error ? equipErr.message : String(equipErr),
        },
        "Demurrage clock bridge skipped out-of-sequence or duplicate transition",
      );
    }
  }

  const actor: SecurityActorContext = {
    ...DEFAULT_OPERATOR_ACTOR,
    ...input.actor,
    userId: input.actor?.userId || `usr_${input.source.toLowerCase()}_gateway`,
    organizationId:
      input.actor?.organizationId ||
      shipment.companyId ||
      DEFAULT_OPERATOR_ACTOR.organizationId,
  };

  // 5. Open idempotent ETA-slip exception + emit shipment.eta_slipped if threshold breached
  let etaSlipExceptionId: string | null = null;
  if (etaSlip.exceededThreshold) {
    const existingExceptions = await db
      .select({
        exceptionId: scmOperationalExceptionsV2.exceptionId,
        status: scmOperationalExceptionsV2.status,
        title: scmOperationalExceptionsV2.title,
      })
      .from(scmOperationalExceptionsV2)
      .where(eq(scmOperationalExceptionsV2.shipmentId, shipment.id));

    const openSlipExc = existingExceptions.find(
      (e) =>
        e.status.toUpperCase() !== "RESOLVED" &&
        e.title.toUpperCase().includes("ETA SLIP"),
    );

    if (openSlipExc) {
      etaSlipExceptionId = openSlipExc.exceptionId;
    } else {
      etaSlipExceptionId = `exc_eta_${crypto.randomUUID().slice(0, 12)}`;
      const category =
        cleanEventCode === "ROLL" || cleanEventCode === "RL"
          ? "CARRIER_ROLL"
          : "WEATHER_DELAY";

      await db.insert(scmOperationalExceptionsV2).values({
        exceptionId: etaSlipExceptionId,
        shipmentId: shipment.id,
        category,
        severity: etaSlip.severity === "CRITICAL" ? "CRITICAL" : "MAJOR",
        status: "OPEN",
        title: `ETA Slip Detected (+${etaSlip.slipHours}h) via ${input.source}`,
        description:
          input.disruptionReason ||
          `Carrier ${input.source} telemetry reported +${etaSlip.slipHours}h arrival slip at ${locationText} (${etaSlip.baselineEtaIso || "scheduled"} -> ${etaSlip.newEtaIso || "delayed"}).`,
        isBlocking: etaSlip.isBlocking ? 1 : 0,
        assignedTeam: "CARRIER_OPERATIONS",
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    await outboxBus.publish({
      eventType: "shipment.eta_slipped",
      producerContext: `carrier-telemetry-${input.source.toLowerCase()}`,
      aggregateType: "Shipment",
      aggregateId: shipment.id,
      correlationId: shipment.trackingNumber || shipment.id,
      causationId: eventLogId,
      actor,
      payload: {
        shipmentId: shipment.id,
        trackingNumber: shipment.trackingNumber,
        companyId: shipment.companyId,
        source: input.source,
        sourceEventId: input.sourceEventId,
        eventCode: cleanEventCode,
        location: locationText,
        containerNumber: cleanContainer,
        vesselName: input.vesselName ?? shipment.vesselName ?? null,
        baselineEtaIso: etaSlip.baselineEtaIso,
        newEtaIso: etaSlip.newEtaIso,
        slipHours: etaSlip.slipHours,
        severity: etaSlip.severity,
        isBlocking: etaSlip.isBlocking,
        exceptionId: etaSlipExceptionId,
        reason: input.disruptionReason ?? null,
        detectedAt: new Date().toISOString(),
      },
    });
  }

  // 6. Emit canonical carrier.milestone.ingested onto outboxBus
  await outboxBus.publish({
    eventType: "carrier.milestone.ingested",
    producerContext: `carrier-telemetry-${input.source.toLowerCase()}`,
    aggregateType: "Shipment",
    aggregateId: shipment.id,
    correlationId: shipment.trackingNumber || shipment.id,
    causationId: eventLogId,
    actor,
    payload: {
      eventLogId,
      shipmentId: shipment.id,
      trackingNumber: shipment.trackingNumber,
      companyId: shipment.companyId,
      source: input.source,
      sourceEventId: input.sourceEventId,
      eventCode: cleanEventCode,
      status: input.statusLabel || cleanEventCode,
      location: locationText,
      containerNumber: cleanContainer,
      vesselName: input.vesselName ?? shipment.vesselName ?? null,
      voyageNumber: input.voyageNumber ?? shipment.voyageNumber ?? null,
      eta: etaSlip.newEtaIso,
      slipHours: etaSlip.slipHours,
      etaSlipped: etaSlip.exceededThreshold,
      equipmentMilestone,
      demurrageClockTriggered,
      recordedAt: eventTime.toISOString(),
    },
  });

  return {
    linked: true,
    duplicate: false,
    shipmentId: shipment.id,
    companyId: shipment.companyId,
    eventLogId,
    equipmentMilestone,
    demurrageClockTriggered,
    etaSlip,
    etaSlipExceptionId,
  };
}

// ============================================================================
// 4. UNIFIED ZERO-LEAK CARRIER TELEMETRY READ MODEL
// ============================================================================

/**
 * Aggregates chronological DCSA 3.0, EDI 315/214, and AIS carrier telemetry,
 * ETA-slip state, and active container D&D free-time clocks for a shipment.
 * When `isExternalRole === true`, strips all financial tariff/accrual figures and
 * internal operational triage fields (Zero-Leak).
 */
export async function getShipmentCarrierTelemetry(
  shipmentId: string,
  options: { isExternalRole?: boolean } = {},
): Promise<ShipmentCarrierTelemetryResponse | null> {
  const isExternal = Boolean(options.isExternalRole);

  const [shipment] = await db
    .select()
    .from(shipments)
    .where(eq(shipments.id, shipmentId))
    .limit(1);

  if (!shipment) return null;

  let scheduledArrivalIso: string | null = null;
  if (shipment.scheduleId) {
    const [sched] = await db
      .select({ arrivalDate: schedules.arrivalDate })
      .from(schedules)
      .where(eq(schedules.id, shipment.scheduleId))
      .limit(1);
    if (sched?.arrivalDate) {
      scheduledArrivalIso =
        parseDateSafe(sched.arrivalDate)?.toISOString() ?? null;
    }
  }

  const [dcsaRows, ediRows, logRows, contRows, excRows] = await Promise.all([
    db
      .select()
      .from(dcsaEventsLog)
      .where(eq(dcsaEventsLog.scmLinkedShipmentId, shipment.id))
      .orderBy(desc(dcsaEventsLog.createdAt))
      .limit(30),
    db
      .select()
      .from(ediStatusMilestones)
      .where(eq(ediStatusMilestones.shipmentId, shipment.id))
      .orderBy(desc(ediStatusMilestones.eventTimestamp))
      .limit(30),
    db
      .select()
      .from(shipmentEventLogs)
      .where(eq(shipmentEventLogs.shipmentId, shipment.id))
      .orderBy(desc(shipmentEventLogs.recordedAt))
      .limit(40),
    db.select().from(containers).where(eq(containers.shipmentId, shipment.id)),
    db
      .select()
      .from(scmOperationalExceptionsV2)
      .where(eq(scmOperationalExceptionsV2.shipmentId, shipment.id))
      .orderBy(desc(scmOperationalExceptionsV2.createdAt))
      .limit(20),
  ]);

  const events: CarrierTelemetryEventItem[] = [];

  for (const row of dcsaRows) {
    events.push({
      id: row.eventId,
      source: "DCSA",
      eventCode: row.eventTypeCode,
      summary: `DCSA ${row.eventType} ${row.eventTypeCode} (${row.eventClassifierCode})`,
      location: row.locationLocode,
      containerNumber: row.equipmentReference,
      vesselName: row.vesselName,
      eventTimestamp: row.eventDateTime,
      isDisruption: Boolean(row.exceptionTriggered),
    });
  }

  for (const row of ediRows) {
    events.push({
      id: row.id,
      source: "EDI",
      eventCode: row.statusCode,
      summary: `EDI ${row.transactionSet} ${row.milestoneName}`,
      location: row.locationUnlocode || row.locationCity,
      containerNumber: row.containerNumber,
      vesselName: row.vesselName,
      eventTimestamp: row.eventTimestamp,
      isDisruption: Boolean(row.isException),
    });
  }

  let latestEtaIso: string | null = null;
  let latestEtaRecordedMs = -1;
  let latestEtaSlipHours = 0;

  for (const row of logRows) {
    const statusText = row.status || "";
    const recordedDate =
      row.recordedAt instanceof Date ? row.recordedAt : new Date();
    const recordedMs = recordedDate.getTime();

    const etaMatch = statusText.match(/ETA:([^\s|]+)/i);
    if (etaMatch?.[1]) {
      const parsedEta = parseDateSafe(etaMatch[1]);
      if (parsedEta) {
        const parsedIso = parsedEta.toISOString();
        // Prefer the newest recordedAt; if two events arrive in the same second,
        // prefer the later ETA timestamp so slippage updates are deterministic.
        if (
          latestEtaIso === null ||
          recordedMs > latestEtaRecordedMs ||
          (recordedMs === latestEtaRecordedMs && parsedIso > latestEtaIso)
        ) {
          latestEtaIso = parsedIso;
          latestEtaRecordedMs = recordedMs;
        }
      }
    }

    const slipMatch = statusText.match(/Slip:\+([0-9.]+)h/i);
    const rowSlip = slipMatch?.[1] ? Number(slipMatch[1]) : 0;
    if (rowSlip > latestEtaSlipHours) {
      latestEtaSlipHours = rowSlip;
    }

    const aisMatch = statusText.match(/^\[AIS:([^\]]+)\]\s*(.*)$/i);
    if (aisMatch) {
      events.push({
        id: row.id,
        source: "AIS",
        eventCode: aisMatch[1],
        summary: aisMatch[2].replace(/\|.*$/, "").trim() || aisMatch[1],
        location: row.location,
        containerNumber: null,
        vesselName: shipment.vesselName,
        eventTimestamp: recordedDate.toISOString(),
        isDisruption: rowSlip >= DEFAULT_ETA_SLIP_THRESHOLD_HOURS,
      });
    }
  }

  events.sort(
    (a, b) =>
      new Date(b.eventTimestamp).getTime() -
      new Date(a.eventTimestamp).getTime(),
  );

  // Active container Demurrage & Detention clocks (Zero-Leak sanitized for external roles)
  const containerClocks: CarrierContainerClockView[] = [];
  for (const cont of contRows) {
    try {
      const calc = await DemurrageEngineService.calculateEquipmentDAndD(
        cont.containerNumber,
      );
      const baseClock: CarrierContainerClockView = {
        containerNumber: cont.containerNumber,
        demurrageStarted: calc.demurrage.started,
        demurrageCompleted: calc.demurrage.completed,
        demurrageDwellDays: calc.demurrage.netDwellDays,
        demurrageFreeDays: calc.demurrage.freeDaysAllowed,
        demurrageBillableDays: calc.demurrage.billableDays,
        detentionStarted: calc.detention.started,
        detentionCompleted: calc.detention.completed,
        detentionDwellDays: calc.detention.netDwellDays,
        detentionFreeDays: calc.detention.freeDaysAllowed,
        detentionBillableDays: calc.detention.billableDays,
      };
      if (!isExternal) {
        baseClock.estimatedDemurrageFee = calc.demurrage.accruedAmount;
        baseClock.estimatedDetentionFee = calc.detention.accruedAmount;
        baseClock.currency = calc.currency;
      }
      containerClocks.push(baseClock);
    } catch {
      // Skip containers with no calculable clock
    }
  }

  const alerts = excRows.map((e) => {
    if (isExternal) {
      const safe = sanitizeCustomerPortalAlert({
        exceptionId: e.exceptionId,
        category: e.category,
        severity: e.severity,
        status: e.status,
        createdAt: e.createdAt,
      });
      return {
        id: safe.id,
        category: safe.category,
        severity: safe.severity,
        status: safe.status,
        message: safe.customerMessage,
        recordedAt: safe.recordedAt,
      };
    }

    return {
      id: e.exceptionId,
      category: e.category,
      severity: e.severity,
      status: e.status,
      message: e.title,
      isBlocking: Boolean(e.isBlocking),
      recordedAt:
        e.createdAt instanceof Date
          ? e.createdAt.toISOString()
          : new Date().toISOString(),
    };
  });

  const hasActiveEtaSlip =
    latestEtaSlipHours >= DEFAULT_ETA_SLIP_THRESHOLD_HOURS ||
    excRows.some(
      (e) =>
        e.status.toUpperCase() !== "RESOLVED" &&
        e.title.toUpperCase().includes("ETA SLIP"),
    );

  return {
    shipmentId: shipment.id,
    trackingNumber: shipment.trackingNumber,
    status: shipment.status,
    origin: shipment.origin,
    destination: shipment.destination,
    vesselName: shipment.vesselName,
    voyageNumber: shipment.voyageNumber,
    currentCoordinates:
      typeof shipment.currentLat === "number" &&
      typeof shipment.currentLng === "number"
        ? { lat: shipment.currentLat, lng: shipment.currentLng }
        : null,
    scheduledArrivalIso,
    latestEtaIso,
    latestEtaSlipHours,
    hasActiveEtaSlip,
    events,
    containerClocks,
    alerts,
  };
}
