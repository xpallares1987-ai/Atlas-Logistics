/**
 * @file customs.ts
 * @description Multi-procedure customs declarations, duty/VAT computations, and inspection holds.
 * @module scm/contexts/trade-consolidation/customs
 * @see docs/architecture/README.md
 */

import crypto from "crypto";
import { v4 as uuidv4 } from "uuid";
import { eq, desc } from "drizzle-orm";
import { db } from "../../../db/index.js";
import { scmCustomsCases } from "../../../db/schema/scm_foundation.js";
import {
  SecurityActorContext,
  DEFAULT_OPERATOR_ACTOR,
  assertInvariant,
} from "../../kernel/primitives.js";
import { outboxBus } from "../../kernel/outbox-bus.js";
import { ingestOperationalTrackingEvent } from "../tracking-events/tracking-events.context.js";
import {
  raiseOperationalException,
  resolveOperationalException,
  listOperationalExceptionsForShipment,
} from "../operational-intelligence/operational-exceptions.context.js";

// ==== 1. CUSTOMS DOMAIN TYPES ====

export interface CustomsTariffItem {
  itemNo: number;
  hsCode: string;
  goodsDescription: string;
  countryOfOrigin: string;
  customsProcedureCode: string;
  statisticalValueEur: number;
  dutyRatePercent: number;
  vatRatePercent: number;
  calculatedDutyEur: number;
  calculatedVatEur: number;
}

export interface CustomsHoldRecord {
  holdId: string;
  reasonCode: string;
  channel: "YELLOW_DOC_CHECK" | "ORANGE" | "RED_PHYSICAL_INSPECTION";
  authorityNotes: string;
  openedAt: string;
  clearedAt?: string | null;
  resolutionNotes?: string | null;
}

export interface CustomsCaseReadModel {
  customsCaseId: string;
  caseNumber: string;
  shipmentId: string;
  procedureType:
    | "EXPORT_CLEARANCE"
    | "IMPORT_CLEARANCE"
    | "TRANSIT_BONDED"
    | "SECURITY_FILING_ENS_ISF_AMS";
  jurisdictionCountry: string;
  customsOfficeLocode: string;
  declarantEoriOrTaxId: string;
  exporterPartyId: string;
  importerOfRecordPartyId: string;
  customsBrokerName: string;
  mrnNumber?: string | null;
  channelAssigned?: string | null;
  state: string;
  tariffItems: CustomsTariffItem[];
  holds: CustomsHoldRecord[];
  openHoldsCount: number;
  totalCalculatedDutyEur: number;
  totalCalculatedVatEur: number;
  updatedAt: string;
}

// ==== 2. ROW MAPPER ====

function mapCustomsRow(
  row: typeof scmCustomsCases.$inferSelect,
): CustomsCaseReadModel {
  const tariffItems: CustomsTariffItem[] = JSON.parse(
    row.tariffItemsJson || "[]",
  );
  const holds: CustomsHoldRecord[] = JSON.parse(row.holdsJson || "[]");
  const openHoldsCount = holds.filter((h) => !h.clearedAt).length;

  return {
    customsCaseId: row.id,
    caseNumber: row.caseNumber,
    shipmentId: row.shipmentId,
    procedureType: row.procedureType as CustomsCaseReadModel["procedureType"],
    jurisdictionCountry: row.jurisdictionCountry,
    customsOfficeLocode: row.customsOfficeLocode,
    declarantEoriOrTaxId: row.declarantEoriOrTaxId,
    exporterPartyId: row.exporterPartyId,
    importerOfRecordPartyId: row.importerOfRecordPartyId,
    customsBrokerName: row.customsBrokerName,
    mrnNumber: row.mrnNumber,
    channelAssigned: row.channelAssigned,
    state: row.state,
    tariffItems,
    holds,
    openHoldsCount,
    totalCalculatedDutyEur: row.totalCalculatedDutyEur,
    totalCalculatedVatEur: row.totalCalculatedVatEur,
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ==== 3. COMMANDS & QUERIES ====

/**
 * Validates tariff items and EORI, calculates duty/VAT totals, and submits a customs case.
 */
export async function createAndSubmitCustomsCase(
  input: {
    shipmentId: string;
    procedureType:
      | "EXPORT_CLEARANCE"
      | "IMPORT_CLEARANCE"
      | "TRANSIT_BONDED"
      | "SECURITY_FILING_ENS_ISF_AMS";
    jurisdictionCountry: string;
    customsOfficeLocode: string;
    declarantEoriOrTaxId: string;
    exporterPartyId?: string;
    importerOfRecordPartyId?: string;
    customsBrokerName?: string;
    tariffItems: Array<{
      hsCode: string;
      goodsDescription: string;
      countryOfOrigin: string;
      customsProcedureCode?: string;
      statisticalValueEur: number;
      dutyRatePercent?: number;
      vatRatePercent?: number;
    }>;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<CustomsCaseReadModel> {
  assertInvariant(
    Boolean(input.declarantEoriOrTaxId) &&
      input.declarantEoriOrTaxId.trim().length >= 8,
    "customs",
    "CUSTOMS_INVALID_TARIFF_OR_EORI",
    "Customs declaration submission requires a valid declarantEoriOrTaxId (>= 8 chars)",
  );

  assertInvariant(
    Array.isArray(input.tariffItems) && input.tariffItems.length > 0,
    "customs",
    "CUSTOMS_INVALID_TARIFF_OR_EORI",
    "Customs declaration submission requires at least one CustomsTariffItem",
  );

  const normalizedItems: CustomsTariffItem[] = input.tariffItems.map(
    (item, idx) => {
      const cleanHs = (item.hsCode || "").replace(/\D/g, "");
      assertInvariant(
        cleanHs.length >= 6 &&
          Boolean(item.countryOfOrigin) &&
          item.statisticalValueEur > 0,
        "customs",
        "CUSTOMS_INVALID_TARIFF_OR_EORI",
        `Tariff item #${idx + 1} requires valid HS Code (>= 6 digits), countryOfOrigin, and statisticalValueEur > 0`,
      );

      const dutyRate = item.dutyRatePercent ?? 4.5;
      const vatRate = item.vatRatePercent ?? 21.0;
      const calculatedDutyEur =
        Math.round(item.statisticalValueEur * (dutyRate / 100) * 100) / 100;
      const calculatedVatEur =
        Math.round(
          (item.statisticalValueEur + calculatedDutyEur) *
            (vatRate / 100) *
            100,
        ) / 100;

      return {
        itemNo: idx + 1,
        hsCode: item.hsCode,
        goodsDescription: item.goodsDescription,
        countryOfOrigin: item.countryOfOrigin,
        customsProcedureCode: item.customsProcedureCode || "4000",
        statisticalValueEur: item.statisticalValueEur,
        dutyRatePercent: dutyRate,
        vatRatePercent: vatRate,
        calculatedDutyEur,
        calculatedVatEur,
      };
    },
  );

  const totalCalculatedDutyEur =
    Math.round(
      normalizedItems.reduce((acc, i) => acc + i.calculatedDutyEur, 0) * 100,
    ) / 100;
  const totalCalculatedVatEur =
    Math.round(
      normalizedItems.reduce((acc, i) => acc + i.calculatedVatEur, 0) * 100,
    ) / 100;

  const id = `cus_${uuidv4()}`;
  const randomSeq = crypto.randomInt(10000, 100000);
  const caseNumber = `CUS-2026-${randomSeq}`;
  const mrnNumber = `26${input.jurisdictionCountry.slice(0, 2).toUpperCase()}00${randomSeq}R9`;
  const now = new Date();

  await db.insert(scmCustomsCases).values({
    id,
    caseNumber,
    shipmentId: input.shipmentId,
    procedureType: input.procedureType,
    jurisdictionCountry: input.jurisdictionCountry,
    customsOfficeLocode: input.customsOfficeLocode,
    declarantEoriOrTaxId: input.declarantEoriOrTaxId,
    exporterPartyId: input.exporterPartyId || "pty_exporter_default",
    importerOfRecordPartyId:
      input.importerOfRecordPartyId || "pty_importer_default",
    customsBrokerName:
      input.customsBrokerName || "Atlas Customs Brokerage S.L.",
    mrnNumber,
    channelAssigned: "GREEN",
    state: "SUBMITTED",
    tariffItemsJson: JSON.stringify(normalizedItems),
    holdsJson: "[]",
    totalCalculatedDutyEur,
    totalCalculatedVatEur,
    organizationId: actor.organizationId,
    branchId: actor.branchId,
    version: 1,
    createdAt: now,
    updatedAt: now,
  });

  const created = (
    await db
      .select()
      .from(scmCustomsCases)
      .where(eq(scmCustomsCases.id, id))
      .limit(1)
  )[0];
  const model = mapCustomsRow(created);

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "customs.CustomsCaseCreated.v1",
      schemaVersion: 1,
      producerContext: "customs",
      aggregateType: "CustomsCase",
      aggregateId: id,
      aggregateVersion: 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_submit_customs_case`,
      actor,
      occurredAt: now.toISOString(),
      payload: model,
    },
  ]);

  await outboxBus.relayPendingEvents();
  return model;
}

/**
 * Places a customs authority inspection hold and triggers SLA pause + exception linkage.
 */
export async function placeCustomsInspectionHold(
  input: {
    customsCaseId: string;
    channel: "YELLOW_DOC_CHECK" | "ORANGE" | "RED_PHYSICAL_INSPECTION";
    reasonCode: string;
    authorityNotes: string;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<CustomsCaseReadModel> {
  const rows = await db
    .select()
    .from(scmCustomsCases)
    .where(eq(scmCustomsCases.id, input.customsCaseId))
    .limit(1);

  assertInvariant(
    rows.length > 0,
    "customs",
    "CUSTOMS_CASE_NOT_FOUND",
    `CustomsCase '${input.customsCaseId}' not found`,
  );

  const ccase = rows[0];
  const holds: CustomsHoldRecord[] = JSON.parse(ccase.holdsJson || "[]");
  const now = new Date();

  holds.push({
    holdId: `chold_${uuidv4()}`,
    reasonCode: input.reasonCode,
    channel: input.channel,
    authorityNotes: input.authorityNotes,
    openedAt: now.toISOString(),
    clearedAt: null,
    resolutionNotes: null,
  });

  await db
    .update(scmCustomsCases)
    .set({
      channelAssigned: input.channel,
      state: "UNDER_INSPECTION_HOLD",
      holdsJson: JSON.stringify(holds),
      version: ccase.version + 1,
      updatedAt: now,
    })
    .where(eq(scmCustomsCases.id, ccase.id));

  // Trigger operational tracking event CUSTOMS_HOLD (which pauses SLA Stop-Clock and creates deduplicated Exception)
  try {
    await ingestOperationalTrackingEvent(
      {
        shipmentId: ccase.shipmentId,
        eventCode: "CUSTOMS_HOLD",
        milestoneCode: "CUSTOMS_CLEARANCE",
        locationLocode: ccase.customsOfficeLocode,
        sourceType: "TERMINAL_PORT_CUSTOMS",
        timestampKind: "ESTIMATED",
        eventTimestamp: now.toISOString(),
        summary: `Aduana (${ccase.jurisdictionCountry}) asigna Canal ${input.channel} en ${ccase.caseNumber}: ${input.authorityNotes}`,
      },
      actor,
    );
  } catch (_ignoredTrackingErr) {
    // Gracefully continue if milestone tracking plan is not yet initialized for this shipment
  }

  const updated = (
    await db
      .select()
      .from(scmCustomsCases)
      .where(eq(scmCustomsCases.id, ccase.id))
      .limit(1)
  )[0];
  const model = mapCustomsRow(updated);

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "customs.CustomsBlocked.v1",
      schemaVersion: 1,
      producerContext: "customs",
      aggregateType: "CustomsCase",
      aggregateId: ccase.id,
      aggregateVersion: ccase.version + 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_place_customs_hold`,
      actor,
      occurredAt: now.toISOString(),
      payload: model,
    },
  ]);

  await outboxBus.relayPendingEvents();

  // Bidirectional link: automatically raise an operational exception if hold is placed
  try {
    await raiseOperationalException(
      {
        shipmentId: ccase.shipmentId,
        category: "SECURITY_AUDIT_HOLD",
        severity:
          input.channel === "RED_PHYSICAL_INSPECTION" ? "CRITICAL" : "MAJOR",
        isBlocking: true,
        title: `Retención Aduanera (Canal ${input.channel}): ${input.authorityNotes}`,
        description: `Expediente aduanero ${ccase.caseNumber} en ${ccase.customsOfficeLocode} retiene despacho por ${input.reasonCode}: ${input.authorityNotes}. Inspección requerida.`,
        assignedTeam: "CUSTOMS_COMPLIANCE",
      },
      actor,
    );
  } catch (_ignored) {}

  return model;
}

/**
 * Clears open customs holds, releases the customs case, resumes SLA, and resolves linked exceptions.
 */
export async function clearCustomsHoldAndRelease(
  input: {
    customsCaseId: string;
    clearOpenHolds: boolean;
    resolutionNotes?: string;
  },
  actor: SecurityActorContext = DEFAULT_OPERATOR_ACTOR,
): Promise<CustomsCaseReadModel> {
  const rows = await db
    .select()
    .from(scmCustomsCases)
    .where(eq(scmCustomsCases.id, input.customsCaseId))
    .limit(1);

  assertInvariant(
    rows.length > 0,
    "customs",
    "CUSTOMS_CASE_NOT_FOUND",
    `CustomsCase '${input.customsCaseId}' not found`,
  );

  const ccase = rows[0];
  const holds: CustomsHoldRecord[] = JSON.parse(ccase.holdsJson || "[]");
  const now = new Date();

  if (input.clearOpenHolds) {
    for (const h of holds) {
      if (!h.clearedAt) {
        h.clearedAt = now.toISOString();
        h.resolutionNotes =
          input.resolutionNotes ||
          "Inspección documental/física superada con conformidad aduanera";
      }
    }
  }

  const remainingOpenHolds = holds.filter((h) => !h.clearedAt);

  // Invariant: A CustomsCase cannot transition to RELEASED while any CustomsHoldRecord remains open
  assertInvariant(
    remainingOpenHolds.length === 0,
    "customs",
    "CUSTOMS_CANNOT_RELEASE_WITH_OPEN_HOLD",
    `CustomsCase '${ccase.caseNumber}' has ${remainingOpenHolds.length} open inspection hold(s) and cannot be released until cleared`,
  );

  await db
    .update(scmCustomsCases)
    .set({
      channelAssigned: "GREEN",
      state: "RELEASED",
      holdsJson: JSON.stringify(holds),
      version: ccase.version + 1,
      updatedAt: now,
    })
    .where(eq(scmCustomsCases.id, ccase.id));

  // Trigger operational tracking event CUSTOMS_RELEASED (which resumes SLA Stop-Clock and advances Workflow Runtime)
  try {
    await ingestOperationalTrackingEvent(
      {
        shipmentId: ccase.shipmentId,
        eventCode: "CUSTOMS_RELEASED",
        milestoneCode: "CUSTOMS_CLEARANCE",
        locationLocode: ccase.customsOfficeLocode,
        sourceType: "TERMINAL_PORT_CUSTOMS",
        timestampKind: "ACTUAL",
        eventTimestamp: now.toISOString(),
        summary: `Levante Aduanero (${ccase.caseNumber} · MRN ${ccase.mrnNumber}) confirmado en ${ccase.customsOfficeLocode}`,
      },
      actor,
    );
  } catch (_ignoredTrackingErr) {
    // Gracefully continue if milestone tracking plan is not yet initialized for this shipment
  }

  const updated = (
    await db
      .select()
      .from(scmCustomsCases)
      .where(eq(scmCustomsCases.id, ccase.id))
      .limit(1)
  )[0];
  const model = mapCustomsRow(updated);

  await outboxBus.enqueueEvents([
    {
      eventId: `evt_${uuidv4()}`,
      eventType: "customs.CustomsReleased.v1",
      schemaVersion: 1,
      producerContext: "customs",
      aggregateType: "CustomsCase",
      aggregateId: ccase.id,
      aggregateVersion: ccase.version + 1,
      correlationId: `corr_${uuidv4()}`,
      causationId: `cmd_release_customs_case`,
      actor,
      occurredAt: now.toISOString(),
      payload: model,
    },
  ]);

  await outboxBus.relayPendingEvents();

  // Bidirectional link: resolve any open operational exception
  try {
    const openExceptions = await listOperationalExceptionsForShipment(
      ccase.shipmentId,
    );
    const holdExcs = openExceptions.filter(
      (e) => e.status === "OPEN" && e.category === "SECURITY_AUDIT_HOLD",
    );
    for (const exc of holdExcs) {
      await resolveOperationalException(
        exc.exceptionId,
        {
          resolutionNotes:
            input.resolutionNotes ||
            "Levante aduanero otorgado con conformidad (Canal Verde)",
          resolutionStatus: "RESOLVED",
        },
        actor,
      );
    }
  } catch (_ignored) {}

  return model;
}

/**
 * Lists all customs clearance cases associated with a shipment.
 */
export async function getCustomsCasesForShipment(
  shipmentId: string,
): Promise<CustomsCaseReadModel[]> {
  const rows = await db
    .select()
    .from(scmCustomsCases)
    .where(eq(scmCustomsCases.shipmentId, shipmentId))
    .orderBy(desc(scmCustomsCases.updatedAt));
  return rows.map(mapCustomsRow);
}
