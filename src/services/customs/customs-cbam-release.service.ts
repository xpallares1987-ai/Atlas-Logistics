/**
 * @file customs-cbam-release.service.ts
 * @description ADR 0086 Customs & EU CBAM Automated Duty Accrual, Annex I CN
 * Verification, Zero-Markup Disbursement Audit, and Cargo Release Orchestrator.
 * @module @atlas/services/customs/customs-cbam-release
 * @see {@link docs/adr/0086-customs-cbam-duty-accrual-and-cargo-release-cohesion.md}
 */

import { and, desc, eq, inArray } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { db } from "../../db/index.js";
import {
  cbamDeclarationLines,
  cbamEexQuotes,
  cbamGoodsCatalog,
} from "../../db/schema/cbam.js";
import { companies } from "../../db/schema/core.js";
import {
  customsClearances,
  customsClearanceShipments,
  customsDisbursements,
} from "../../db/schema/customs_brokerage.js";
import { costs } from "../../db/schema/finance.js";
import { shipments } from "../../db/schema/operations.js";
import { fromCents } from "../../lib/money.js";
import {
  evaluateCargoReleaseReadiness,
  type CargoReleaseAssessment,
  type CbamDeclarationLineInput,
  type CustomsClearanceInput,
  type CustomsDisbursementInput,
} from "../../scm/engines/customs-cbam-release.engine.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import {
  DEFAULT_OPERATOR_ACTOR,
  type SecurityActorContext,
} from "../../scm/kernel/primitives.js";

// ==== 1. ERRORS & CONTRACTS ====

export class CustomsReleaseError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly assessment?: CargoReleaseAssessment;

  constructor(
    message: string,
    statusCode: number,
    code: string,
    assessment?: CargoReleaseAssessment,
  ) {
    super(message);
    this.name = "CustomsReleaseError";
    this.statusCode = statusCode;
    this.code = code;
    this.assessment = assessment;
  }
}

export interface ShipmentReleaseReadinessResult {
  shipmentId: string;
  companyId: string;
  shipmentStatus: string;
  trackingNumber: string | null;
  eexCarbonPriceEur: number | null;
  existingAccruedCostCount: number;
  assessment: CargoReleaseAssessment;
}

export interface AuthorizeCargoReleaseInput {
  shipmentId: string;
  actor?: Partial<SecurityActorContext>;
}

export interface AuthorizeCargoReleaseResult {
  shipmentId: string;
  companyId: string;
  authorized: true;
  authorizedAt: string;
  assessment: CargoReleaseAssessment;
  postedCostIds: string[];
  skippedExistingCostIds: string[];
}

// ==== 2. HELPERS ====

function buildActor(
  actor?: Partial<SecurityActorContext>,
): SecurityActorContext {
  return {
    ...DEFAULT_OPERATOR_ACTOR,
    ...(actor || {}),
    userId: actor?.userId || DEFAULT_OPERATOR_ACTOR.userId,
    organizationId:
      actor?.organizationId || DEFAULT_OPERATOR_ACTOR.organizationId,
    legalEntityId: actor?.legalEntityId || DEFAULT_OPERATOR_ACTOR.legalEntityId,
    branchId: actor?.branchId || DEFAULT_OPERATOR_ACTOR.branchId,
    teamIds: actor?.teamIds || DEFAULT_OPERATOR_ACTOR.teamIds,
    roles: actor?.roles || DEFAULT_OPERATOR_ACTOR.roles,
  };
}

function resolveEffectiveCreditHoldStatus(
  company: typeof companies.$inferSelect | undefined,
): { status: "CLEAR" | "ON_HOLD" | "OVERRIDE"; reason: string | null } {
  if (!company) {
    return { status: "CLEAR", reason: null };
  }
  if (
    company.creditHoldStatus === "OVERRIDE" &&
    company.creditHoldOverrideUntil instanceof Date &&
    company.creditHoldOverrideUntil.getTime() < Date.now()
  ) {
    return {
      status: "ON_HOLD",
      reason:
        company.creditHoldReason ||
        "Credit hold override has expired and must be renewed.",
    };
  }
  return {
    status: company.creditHoldStatus,
    reason: company.creditHoldReason ?? null,
  };
}

// ==== 3. READINESS EVALUATION ====

/**
 * Loads all live SQLite entities (shipment, linked DUA/MRN clearances,
 * zero-markup disbursements, CBAM Annex I CN catalog, CBAM declaration lines,
 * latest EEX carbon price, and company ADR 0085 credit hold) and evaluates the
 * 4-gate ADR 0086 cargo release readiness contract.
 */
export async function evaluateShipmentReleaseReadiness(
  shipmentId: string,
): Promise<ShipmentReleaseReadinessResult> {
  const [shipment] = await db
    .select()
    .from(shipments)
    .where(eq(shipments.id, shipmentId))
    .limit(1);

  if (!shipment) {
    throw new CustomsReleaseError(
      `Shipment "${shipmentId}" not found.`,
      404,
      "SHIPMENT_NOT_FOUND",
    );
  }

  const [company] = await db
    .select()
    .from(companies)
    .where(eq(companies.id, shipment.companyId))
    .limit(1);

  const clearanceLinks = await db
    .select()
    .from(customsClearanceShipments)
    .where(eq(customsClearanceShipments.shipmentId, shipmentId));

  const linkedClearanceIds = [
    ...new Set(clearanceLinks.map((link) => link.clearanceId)),
  ];

  const clearanceRows =
    linkedClearanceIds.length > 0
      ? await db
          .select()
          .from(customsClearances)
          .where(inArray(customsClearances.id, linkedClearanceIds))
      : [];

  const disbursementRows = await db
    .select()
    .from(customsDisbursements)
    .where(eq(customsDisbursements.shipmentId, shipmentId));

  const catalogRows = await db
    .select({ cnCode: cbamGoodsCatalog.cnCode })
    .from(cbamGoodsCatalog);

  const cbamLineRows = await db
    .select()
    .from(cbamDeclarationLines)
    .where(eq(cbamDeclarationLines.shipmentId, shipmentId));

  const [latestQuote] = await db
    .select()
    .from(cbamEexQuotes)
    .orderBy(desc(cbamEexQuotes.publishedAt))
    .limit(1);

  const existingAccruals = await db
    .select({ id: costs.id })
    .from(costs)
    .where(
      and(
        eq(costs.shipmentId, shipmentId),
        eq(costs.sourceType, "CUSTOMS_CLEARANCE"),
      ),
    );

  const clearanceInputs: CustomsClearanceInput[] = clearanceRows.map((c) => ({
    id: c.id,
    clearanceNumber: c.clearanceNumber,
    mrn: c.mrn,
    taricCode: c.taricCode,
    status: c.status,
    routingChannel: c.routingChannel,
    assessedDutyEur: Number(c.assessedDutyAmountEur) || 0,
    assessedVatEur: Number(c.assessedVatAmountEur) || 0,
    totalDisbursementEur: Number(c.totalDisbursementEur) || 0,
    isCbamApplicable: Boolean(c.isCbamApplicable),
    cbamDeclarationLineId: c.cbamDeclarationLineId ?? null,
  }));

  const disbursementInputs: CustomsDisbursementInput[] = disbursementRows.map(
    (d) => ({
      id: d.id,
      clearanceId: d.clearanceId,
      disbursementType: d.disbursementType,
      incurredCostEur: Number(d.incurredCostAmountEur) || 0,
      billedRevenueEur: Number(d.billedRevenueAmountEur) || 0,
      markupEur: Number(d.markupAmountEur) || 0,
      isZeroMarkupValidated: Boolean(d.isZeroMarkupValidated),
    }),
  );

  const cbamLineInputs: CbamDeclarationLineInput[] = cbamLineRows.map(
    (line) => ({
      id: line.id,
      duaBox33HsCode: line.duaBox33HsCode,
      totalLineEmissionsTco2e: Number(line.totalLineEmissionsTco2e) || 0,
      lineNetLiabilityEur: Number(line.lineNetLiabilityEur) || 0,
    }),
  );

  const eexCarbonPriceEur = latestQuote
    ? Number(latestQuote.auctionAveragePriceEur)
    : null;
  const creditHold = resolveEffectiveCreditHoldStatus(company);

  const assessment = evaluateCargoReleaseReadiness({
    shipmentId: shipment.id,
    companyId: shipment.companyId,
    clearances: clearanceInputs,
    disbursements: disbursementInputs,
    cbamCatalogCnCodes: catalogRows.map((row) => row.cnCode),
    cbamLines: cbamLineInputs,
    eexCarbonPriceEur,
    creditHoldStatus: creditHold.status,
    creditHoldReason: creditHold.reason,
  });

  return {
    shipmentId: shipment.id,
    companyId: shipment.companyId,
    shipmentStatus: shipment.status,
    trackingNumber: shipment.trackingNumber ?? null,
    eexCarbonPriceEur,
    existingAccruedCostCount: existingAccruals.length,
    assessment,
  };
}

// ==== 4. CARGO RELEASE AUTHORIZATION & IDEMPOTENT ACCRUAL POSTING ====

/**
 * Authorizes cargo release for a shipment only when all 4 ADR 0086 gates pass.
 * Idempotently posts `CUSTOMS_DUTY` and `CBAM_LIABILITY` accruals into `costs`
 * and publishes `customs.duty_accrued` / `customs.cargo_released` outbox events.
 */
export async function authorizeShipmentCargoRelease(
  input: AuthorizeCargoReleaseInput,
): Promise<AuthorizeCargoReleaseResult> {
  const readiness = await evaluateShipmentReleaseReadiness(input.shipmentId);
  const { assessment, companyId } = readiness;

  if (!assessment.canAuthorizeRelease) {
    throw new CustomsReleaseError(
      `Cargo release blocked for shipment "${input.shipmentId}": ${assessment.blockingCodes.join(", ")}`,
      409,
      "CARGO_RELEASE_BLOCKED",
      assessment,
    );
  }

  const fullActor = buildActor({
    ...input.actor,
    organizationId: input.actor?.organizationId || companyId,
  });

  const existingCostRows = await db
    .select()
    .from(costs)
    .where(
      and(
        eq(costs.shipmentId, input.shipmentId),
        eq(costs.sourceType, "CUSTOMS_CLEARANCE"),
      ),
    );

  const existingByKey = new Map<string, string>();
  for (const row of existingCostRows) {
    const key = `${row.costCategory || ""}::${row.sourceEntityId || ""}`;
    existingByKey.set(key, row.id);
  }

  const now = new Date();
  const postedCostIds: string[] = [];
  const skippedExistingCostIds: string[] = [];

  for (const accrual of assessment.plannedAccruals) {
    const key = `${accrual.costCategory}::${accrual.sourceEntityId}`;
    const existingId = existingByKey.get(key);
    if (existingId) {
      skippedExistingCostIds.push(existingId);
      continue;
    }

    const costId = `cost_cust_${uuidv4().slice(0, 12)}`;
    await db.insert(costs).values({
      id: costId,
      shipmentId: input.shipmentId,
      amount: fromCents(accrual.amountCents),
      currency: accrual.currency,
      description: accrual.description,
      costCategory: accrual.costCategory,
      sourceType: accrual.sourceType,
      sourceEntityId: accrual.sourceEntityId,
      createdAt: now,
      updatedAt: now,
    });

    postedCostIds.push(costId);
    existingByKey.set(key, costId);
  }

  if (postedCostIds.length > 0) {
    await outboxBus.publish({
      eventType: "customs.duty_accrued",
      aggregateType: "shipment",
      aggregateId: input.shipmentId,
      actor: fullActor,
      payload: {
        shipmentId: input.shipmentId,
        companyId,
        postedCostIds,
        dutyAndVatCents: assessment.totals.dutyAndVatCents,
        cbamLiabilityCents: assessment.totals.cbamLiabilityCents,
        totalLandedComplianceCents:
          assessment.totals.totalLandedComplianceCents,
        currency: assessment.totals.currency,
      },
    });
  }

  await outboxBus.publish({
    eventType: "customs.cargo_released",
    aggregateType: "shipment",
    aggregateId: input.shipmentId,
    actor: fullActor,
    payload: {
      shipmentId: input.shipmentId,
      companyId,
      authorizedAt: now.toISOString(),
      cbamRequired: assessment.cbamRequired,
      matchedCbamCnCodes: assessment.matchedCbamCnCodes,
      postedCostIds,
      skippedExistingCostIds,
    },
  });

  return {
    shipmentId: input.shipmentId,
    companyId,
    authorized: true,
    authorizedAt: now.toISOString(),
    assessment,
    postedCostIds,
    skippedExistingCostIds,
  };
}
