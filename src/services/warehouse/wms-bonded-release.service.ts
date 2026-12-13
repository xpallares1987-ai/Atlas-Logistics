/**
 * @file wms-bonded-release.service.ts
 * @description ADR 0088 WMS/CFS Bonded Warehouse Release -> ADR 0086 Customs
 * Release Gate, Guarantee Credit Restoration, AEAT Stock Ledger, and 3PL
 * Storage / CFS Handling Billing Orchestrator.
 * @module @atlas/services/warehouse/wms-bonded-release
 * @see {@link docs/adr/0088-wms-bonded-release-customs-gate-and-3pl-storage-billing.md}
 */

import { and, desc, eq } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { db } from "../../db/index.js";
import {
  customsDischargeDeclarations,
  customsGuarantees,
  customsInventoryLots,
  customsStockLedgerEntries,
} from "../../db/schema/customs_warehouse.js";
import { costs } from "../../db/schema/finance.js";
import { fromCents } from "../../lib/money.js";
import {
  evaluateBondedLotRelease,
  type BondedDischargeRegime,
  type BondedReleaseAssessment,
  type CustomsReleaseGateSummary,
} from "../../scm/engines/wms-bonded-release.engine.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import {
  DEFAULT_OPERATOR_ACTOR,
  type SecurityActorContext,
} from "../../scm/kernel/primitives.js";
import {
  CustomsReleaseError,
  evaluateShipmentReleaseReadiness,
} from "../customs/customs-cbam-release.service.js";

// ==== 1. ERRORS & CONTRACTS ====

export class BondedReleaseError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly assessment?: BondedReleaseAssessment;

  constructor(
    message: string,
    statusCode: number,
    code: string,
    assessment?: BondedReleaseAssessment,
  ) {
    super(message);
    this.name = "BondedReleaseError";
    this.statusCode = statusCode;
    this.code = code;
    this.assessment = assessment;
  }
}

export interface EvaluateBondedLotInput {
  lotId: string;
  shipmentId?: string | null;
  dischargeRegime?: BondedDischargeRegime;
  requestedPackages?: number;
  dischargeDuaMrn?: string | null;
  allowExpiredStayOverride?: boolean;
  freeStorageDays?: number;
  dailyRatePerPackageEur?: number;
  handlingRatePerPackageEur?: number;
}

export interface BondedLotReadinessResult {
  lotId: string;
  lotNumber: string;
  facilityId: string;
  guaranteeId: string | null;
  ownerCompanyName: string;
  companyId: string;
  shipmentId: string | null;
  assessment: BondedReleaseAssessment;
}

export interface AuthorizeBondedDischargeInput extends EvaluateBondedLotInput {
  destinationConsigneeName: string;
  destinationCountryCode: string;
  customsClearanceOfficer?: string;
  actor?: Partial<SecurityActorContext>;
}

export interface AuthorizeBondedDischargeResult {
  lotId: string;
  lotNumber: string;
  shipmentId: string | null;
  companyId: string;
  dischargeDeclarationId: string;
  dischargeDeclarationNumber: string;
  ledgerEntryId: string;
  releasedGuaranteeCreditEur: number;
  postedCostIds: string[];
  assessment: BondedReleaseAssessment;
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

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

// ==== 3. READINESS EVALUATION ====

export async function evaluateBondedLotReadiness(
  input: EvaluateBondedLotInput,
): Promise<BondedLotReadinessResult> {
  const [lot] = await db
    .select()
    .from(customsInventoryLots)
    .where(eq(customsInventoryLots.id, input.lotId))
    .limit(1);

  if (!lot) {
    throw new BondedReleaseError(
      `Customs warehouse lot "${input.lotId}" not found.`,
      404,
      "LOT_NOT_FOUND",
    );
  }

  const regime: BondedDischargeRegime = input.dischargeRegime ?? "4071";
  const requestedPackages =
    typeof input.requestedPackages === "number" &&
    Number.isFinite(input.requestedPackages)
      ? input.requestedPackages
      : lot.currentPackageCount;

  const shipmentId = input.shipmentId?.trim() || null;
  let companyId = "c-1";
  let customsReleaseReadiness: CustomsReleaseGateSummary | null = null;

  if (shipmentId) {
    try {
      const adr86 = await evaluateShipmentReleaseReadiness(shipmentId);
      companyId = adr86.companyId;
      customsReleaseReadiness = {
        canAuthorizeRelease: adr86.assessment.canAuthorizeRelease,
        blockingCodes: adr86.assessment.blockingCodes,
      };
    } catch (err) {
      if (err instanceof CustomsReleaseError && err.statusCode === 404) {
        customsReleaseReadiness = null;
      } else {
        throw err;
      }
    }
  }

  const assessment = evaluateBondedLotRelease({
    lotId: lot.id,
    lotNumber: lot.lotNumber,
    lotStatus: lot.status,
    customsRegimeCode: lot.customsRegimeCode,
    currentPackageCount: lot.currentPackageCount,
    currentGrossMassKg: Number(lot.currentGrossMassKg) || 0,
    customsValueEur: Number(lot.customsValueEur) || 0,
    suspendedDutyEur: Number(lot.suspendedDutyAmountEur) || 0,
    suspendedVatEur: Number(lot.suspendedVatAmountEur) || 0,
    totalSuspendedDebtEur: Number(lot.totalSuspendedDebtEur) || 0,
    inclusionDateIso: lot.inclusionDate,
    maxStayDeadlineIso: lot.maxStayDeadlineDate ?? null,
    requestedPackages,
    dischargeRegime: regime,
    dischargeDuaMrn: input.dischargeDuaMrn ?? lot.inclusionDuaMrn ?? null,
    shipmentId,
    customsReleaseReadiness,
    allowExpiredStayOverride: input.allowExpiredStayOverride,
    freeStorageDays: input.freeStorageDays,
    dailyRatePerPackageEur: input.dailyRatePerPackageEur,
    handlingRatePerPackageEur: input.handlingRatePerPackageEur,
  });

  return {
    lotId: lot.id,
    lotNumber: lot.lotNumber,
    facilityId: lot.facilityId,
    guaranteeId: lot.guaranteeId ?? null,
    ownerCompanyName: lot.ownerCompanyName,
    companyId,
    shipmentId,
    assessment,
  };
}

// ==== 4. AUTHORIZE DISCHARGE, GUARANTEE RELEASE & 3PL STORAGE ACCRUALS ====

export async function authorizeBondedLotDischarge(
  input: AuthorizeBondedDischargeInput,
): Promise<AuthorizeBondedDischargeResult> {
  const readiness = await evaluateBondedLotReadiness(input);
  const { assessment, companyId, shipmentId, facilityId, guaranteeId } =
    readiness;

  if (!assessment.canAuthorizeDischarge) {
    throw new BondedReleaseError(
      `Bonded warehouse discharge blocked for lot "${readiness.lotNumber}": ${assessment.blockingCodes.join(", ")}`,
      409,
      "BONDED_RELEASE_BLOCKED",
      assessment,
    );
  }

  const [lot] = await db
    .select()
    .from(customsInventoryLots)
    .where(eq(customsInventoryLots.id, input.lotId))
    .limit(1);

  if (!lot) {
    throw new BondedReleaseError(
      `Customs warehouse lot "${input.lotId}" not found.`,
      404,
      "LOT_NOT_FOUND",
    );
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const fullActor = buildActor({
    ...input.actor,
    organizationId: input.actor?.organizationId || companyId,
  });

  const releasedCreditEur = fromCents(
    assessment.proration.releasedGuaranteeCreditCents,
  );
  const settledDutyEur = fromCents(assessment.proration.settledDutyCents);
  const settledVatEur = fromCents(assessment.proration.settledVatCents);
  const totalSettledTaxesEur = fromCents(
    assessment.proration.totalSettledTaxesCents,
  );

  // 1. Update customs_inventory_lots balances & status
  const remainingDuty = Math.max(
    0,
    round2((Number(lot.suspendedDutyAmountEur) || 0) - settledDutyEur),
  );
  const remainingVat = Math.max(
    0,
    round2((Number(lot.suspendedVatAmountEur) || 0) - settledVatEur),
  );
  const remainingDebt = Math.max(
    0,
    round2((Number(lot.totalSuspendedDebtEur) || 0) - releasedCreditEur),
  );

  await db
    .update(customsInventoryLots)
    .set({
      currentPackageCount: assessment.proration.remainingPackages,
      currentGrossMassKg: assessment.proration.remainingGrossMassKg,
      suspendedDutyAmountEur:
        assessment.proration.remainingPackages === 0 ? 0 : remainingDuty,
      suspendedVatAmountEur:
        assessment.proration.remainingPackages === 0 ? 0 : remainingVat,
      totalSuspendedDebtEur:
        assessment.proration.remainingPackages === 0 ? 0 : remainingDebt,
      status: assessment.proration.nextLotStatus,
      updatedAt: nowIso,
    })
    .where(eq(customsInventoryLots.id, lot.id));

  // 2. Append sequential AEAT/CAU stock ledger entry
  const [lastEntry] = await db
    .select({ seq: customsStockLedgerEntries.entrySequentialNumber })
    .from(customsStockLedgerEntries)
    .orderBy(desc(customsStockLedgerEntries.entrySequentialNumber))
    .limit(1);

  const nextSeq = (lastEntry?.seq ?? 0) + 1;
  const dischargeDeclarationId = `dvd_out_${uuidv4().slice(0, 12)}`;
  const dischargeDeclarationNumber = `DVD-OUT-${now.getUTCFullYear()}-${uuidv4().slice(0, 6).toUpperCase()}`;
  const ledgerEntryId = `led_${uuidv4().slice(0, 12)}`;
  const officer =
    input.customsClearanceOfficer?.trim() ||
    lot.responsibleCustomsAgent ||
    "Atlas Customs Officer";

  await db.insert(customsStockLedgerEntries).values({
    id: ledgerEntryId,
    entrySequentialNumber: nextSeq,
    lotId: lot.id,
    facilityId,
    movementType: assessment.proration.movementType,
    documentReference:
      input.dischargeDuaMrn?.trim() || dischargeDeclarationNumber,
    packagesDelta: -assessment.proration.requestedPackages,
    packagesBalanceAfter: assessment.proration.remainingPackages,
    grossMassDeltaKg: -assessment.proration.dischargedGrossMassKg,
    grossMassBalanceAfterKg: assessment.proration.remainingGrossMassKg,
    releasedSuspendedDebtEur: releasedCreditEur,
    movementTimestamp: nowIso,
    authorizedOfficerOrAgent: officer,
    notes: `ADR 0088 bonded discharge (${assessment.dischargeRegime})${shipmentId ? ` linked to shipment ${shipmentId}` : ""}`,
    createdAt: nowIso,
  });

  // 3. Record customs_discharge_declarations
  await db.insert(customsDischargeDeclarations).values({
    id: dischargeDeclarationId,
    dischargeDeclarationNumber,
    lotId: lot.id,
    dischargeRegimeCode: assessment.dischargeRegime,
    dischargeDuaMrn:
      input.dischargeDuaMrn?.trim() || lot.inclusionDuaMrn || null,
    dischargedPackagesCount: assessment.proration.requestedPackages,
    dischargedGrossMassKg: assessment.proration.dischargedGrossMassKg,
    dischargedCustomsValueEur: assessment.proration.dischargedCustomsValueEur,
    settledDutyAmountEur: settledDutyEur,
    settledVatAmountEur: settledVatEur,
    totalSettledTaxesEur,
    releasedGuaranteeCreditEur: releasedCreditEur,
    destinationConsigneeName: input.destinationConsigneeName.trim(),
    destinationCountryCode: input.destinationCountryCode.trim().toUpperCase(),
    dischargeDate: nowIso,
    status: "AUTHORIZED_RELEASE",
    customsClearanceOfficer: officer,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  // 4. Restore prorated available credit on customs_guarantees
  if (guaranteeId && releasedCreditEur > 0) {
    const [grn] = await db
      .select()
      .from(customsGuarantees)
      .where(eq(customsGuarantees.id, guaranteeId))
      .limit(1);
    if (grn) {
      const nextCommitted = Math.max(
        0,
        round2(
          (Number(grn.committedSuspendedDebtEur) || 0) - releasedCreditEur,
        ),
      );
      const nextAvailable = Math.min(
        Number(grn.totalGuaranteeAmountEur) || 0,
        round2((Number(grn.availableCreditEur) || 0) + releasedCreditEur),
      );
      await db
        .update(customsGuarantees)
        .set({
          committedSuspendedDebtEur: nextCommitted,
          availableCreditEur: nextAvailable,
          updatedAt: nowIso,
        })
        .where(eq(customsGuarantees.id, grn.id));
    }
  }

  // 5. Idempotently post WMS_STORAGE + CFS_HANDLING accruals into Job P&L costs
  const postedCostIds: string[] = [];
  if (shipmentId && assessment.plannedAccruals.length > 0) {
    const existingRows = await db
      .select({
        costCategory: costs.costCategory,
        sourceEntityId: costs.sourceEntityId,
      })
      .from(costs)
      .where(
        and(
          eq(costs.shipmentId, shipmentId),
          eq(costs.sourceType, "WMS_CFS"),
          eq(costs.sourceEntityId, dischargeDeclarationId),
        ),
      );
    const existingCats = new Set(existingRows.map((r) => r.costCategory));

    for (const accrual of assessment.plannedAccruals) {
      if (existingCats.has(accrual.costCategory)) continue;
      const costId = `cost_wms_${uuidv4().slice(0, 12)}`;
      await db.insert(costs).values({
        id: costId,
        shipmentId,
        amount: fromCents(accrual.amountCents),
        currency: accrual.currency,
        description: accrual.description,
        costCategory: accrual.costCategory,
        sourceType: accrual.sourceType,
        sourceEntityId: dischargeDeclarationId,
        createdAt: now,
        updatedAt: now,
      });
      postedCostIds.push(costId);
    }
  }

  // 6. Publish warehouse.bonded_lot_discharged outbox event
  await outboxBus.publish({
    eventType: "warehouse.bonded_lot_discharged",
    aggregateType: "warehouse",
    aggregateId: lot.id,
    actor: fullActor,
    payload: {
      lotId: lot.id,
      lotNumber: lot.lotNumber,
      shipmentId,
      companyId,
      dischargeRegime: assessment.dischargeRegime,
      dischargeDeclarationId,
      dischargeDeclarationNumber,
      dischargedPackages: assessment.proration.requestedPackages,
      remainingPackages: assessment.proration.remainingPackages,
      releasedGuaranteeCreditEur: releasedCreditEur,
      total3plBillingCents: assessment.storageBilling.total3plBillingCents,
      postedCostIds,
    },
  });

  return {
    lotId: lot.id,
    lotNumber: lot.lotNumber,
    shipmentId,
    companyId,
    dischargeDeclarationId,
    dischargeDeclarationNumber,
    ledgerEntryId,
    releasedGuaranteeCreditEur: releasedCreditEur,
    postedCostIds,
    assessment,
  };
}
