/**
 * @file wms-bonded-release.engine.ts
 * @description Pure domain engine for ADR 0088 WMS/CFS Bonded Warehouse
 * Release -> ADR 0086 Customs Release Gate, Guarantee Credit Restoration,
 * and 3PL Storage / CFS Handling Billing Accruals.
 *
 * Strictly framework-independent: zero Drizzle, libSQL, or Fastify imports.
 * @module @atlas/scm/engines/wms-bonded-release
 * @see {@link docs/adr/0088-wms-bonded-release-customs-gate-and-3pl-storage-billing.md}
 */

// ==== 1. DOMAIN TYPES ====

export type BondedDischargeRegime =
  "4071" | "3171" | "7171" | "5171" | "DOMESTIC_COMMERCE_DDA";

export type BondedGateKey =
  | "LOT_STATUS_AND_BALANCE"
  | "ADT_STAY_DEADLINE"
  | "CUSTOMS_CBAM_GATE"
  | "GUARANTEE_AND_LEDGER";

export type BondedGateStatus = "PASS" | "BLOCKED" | "NOT_APPLICABLE";

export interface BondedGateEvaluation {
  gate: BondedGateKey;
  status: BondedGateStatus;
  code: string;
  message: string;
}

export interface CustomsReleaseGateSummary {
  canAuthorizeRelease: boolean;
  blockingCodes: readonly string[];
}

export interface EvaluateBondedReleaseInput {
  lotId: string;
  lotNumber: string;
  lotStatus: string;
  customsRegimeCode: string;
  currentPackageCount: number;
  currentGrossMassKg: number;
  customsValueEur: number;
  suspendedDutyEur: number;
  suspendedVatEur: number;
  totalSuspendedDebtEur: number;
  inclusionDateIso: string;
  maxStayDeadlineIso: string | null;
  requestedPackages: number;
  dischargeRegime: BondedDischargeRegime;
  dischargeDuaMrn: string | null;
  shipmentId: string | null;
  customsReleaseReadiness: CustomsReleaseGateSummary | null;
  allowExpiredStayOverride?: boolean;
  freeStorageDays?: number;
  dailyRatePerPackageEur?: number;
  handlingRatePerPackageEur?: number;
  asOfMs?: number;
}

export interface PlannedWmsCostAccrual {
  costCategory: "WMS_STORAGE" | "CFS_HANDLING";
  sourceType: "WMS_CFS";
  description: string;
  amountCents: number;
  currency: "EUR";
}

export interface BondedReleaseAssessment {
  lotId: string;
  lotNumber: string;
  dischargeRegime: BondedDischargeRegime;
  requiresFreeCirculationGate: boolean;
  overallStatus: "READY" | "BLOCKED";
  canAuthorizeDischarge: boolean;
  blockingCodes: string[];
  gates: BondedGateEvaluation[];
  proration: {
    requestedPackages: number;
    remainingPackages: number;
    nextLotStatus: "PARTIALLY_DISCHARGED" | "CLOSED_DISCHARGED";
    movementType: "PARTIAL_DISCHARGE" | "FULL_DISCHARGE";
    dischargedGrossMassKg: number;
    remainingGrossMassKg: number;
    dischargedCustomsValueEur: number;
    settledDutyCents: number;
    settledVatCents: number;
    totalSettledTaxesCents: number;
    releasedGuaranteeCreditCents: number;
  };
  storageBilling: {
    stayDays: number;
    freeStorageDays: number;
    billableDays: number;
    dailyRatePerPackageEur: number;
    handlingRatePerPackageEur: number;
    storageFeeCents: number;
    handlingFeeCents: number;
    total3plBillingCents: number;
    currency: "EUR";
  };
  plannedAccruals: PlannedWmsCostAccrual[];
}

// ==== 2. HELPERS ====

const FREE_CIRCULATION_REGIMES = new Set<BondedDischargeRegime>([
  "4071",
  "DOMESTIC_COMMERCE_DDA",
]);

const BLOCKED_LOT_STATUSES = new Set([
  "CLOSED_DISCHARGED",
  "CONFISCATED_UNDER_SEAL",
]);

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function eurToCents(eur: number): number {
  if (!Number.isFinite(eur) || eur <= 0) return 0;
  return Math.round(eur * 100);
}

function round2(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 100) / 100;
}

// ==== 3. REGIME-AWARE BONDED RELEASE EVALUATOR ====

/**
 * Evaluates all 4 ADR 0088 bonded warehouse release gates, computes prorated
 * guarantee credit restoration, and calculates integer-cent 3PL storage + CFS
 * handling accruals.
 */
export function evaluateBondedLotRelease(
  input: EvaluateBondedReleaseInput,
): BondedReleaseAssessment {
  const gates: BondedGateEvaluation[] = [];
  const blockingCodes: string[] = [];
  const asOfMs = input.asOfMs ?? Date.now();
  const requiresFreeCirculationGate = FREE_CIRCULATION_REGIMES.has(
    input.dischargeRegime,
  );

  // Gate 1: Lot Status & Physical Balance
  const normalizedStatus = String(input.lotStatus || "").toUpperCase();
  const reqPkgs = Math.trunc(input.requestedPackages);
  const availPkgs = Math.max(0, Math.trunc(input.currentPackageCount));

  if (BLOCKED_LOT_STATUSES.has(normalizedStatus)) {
    blockingCodes.push("LOT_STATUS_NOT_RELEASABLE");
    gates.push({
      gate: "LOT_STATUS_AND_BALANCE",
      status: "BLOCKED",
      code: "LOT_STATUS_NOT_RELEASABLE",
      message: `Lot "${input.lotNumber}" has status "${normalizedStatus}" and cannot be discharged.`,
    });
  } else if (!Number.isFinite(reqPkgs) || reqPkgs <= 0) {
    blockingCodes.push("INVALID_DISCHARGE_QUANTITY");
    gates.push({
      gate: "LOT_STATUS_AND_BALANCE",
      status: "BLOCKED",
      code: "INVALID_DISCHARGE_QUANTITY",
      message: "Requested discharge package count must be greater than zero.",
    });
  } else if (reqPkgs > availPkgs) {
    blockingCodes.push("INSUFFICIENT_LOT_BALANCE");
    gates.push({
      gate: "LOT_STATUS_AND_BALANCE",
      status: "BLOCKED",
      code: "INSUFFICIENT_LOT_BALANCE",
      message: `Requested ${reqPkgs} package(s) exceeds current bonded balance (${availPkgs}).`,
    });
  } else {
    gates.push({
      gate: "LOT_STATUS_AND_BALANCE",
      status: "PASS",
      code: "LOT_BALANCE_OK",
      message: `${reqPkgs} of ${availPkgs} package(s) available for discharge.`,
    });
  }

  // Gate 2: ADT 90-Day Temporary Storage Deadline
  const deadlineMs = input.maxStayDeadlineIso
    ? Date.parse(input.maxStayDeadlineIso)
    : Number.NaN;
  if (!Number.isFinite(deadlineMs)) {
    gates.push({
      gate: "ADT_STAY_DEADLINE",
      status: "NOT_APPLICABLE",
      code: "NO_STAY_DEADLINE",
      message: "Regime has no statutory maximum stay deadline (e.g., DA/ZF).",
    });
  } else if (asOfMs > deadlineMs && !input.allowExpiredStayOverride) {
    blockingCodes.push("ADT_STAY_EXPIRED");
    gates.push({
      gate: "ADT_STAY_DEADLINE",
      status: "BLOCKED",
      code: "ADT_STAY_EXPIRED",
      message: `Bonded stay deadline (${input.maxStayDeadlineIso}) has expired. Customs authority override is required.`,
    });
  } else {
    gates.push({
      gate: "ADT_STAY_DEADLINE",
      status: "PASS",
      code: asOfMs > deadlineMs ? "ADT_EXPIRED_OVERRIDDEN" : "ADT_WITHIN_LIMIT",
      message:
        asOfMs > deadlineMs
          ? "Expired ADT stay authorized under explicit customs override."
          : `Within bonded stay deadline (${input.maxStayDeadlineIso}).`,
    });
  }

  // Gate 3: Regime-Aware ADR 0086 Customs & EU CBAM Gate
  if (requiresFreeCirculationGate) {
    if (!input.shipmentId || !input.customsReleaseReadiness) {
      blockingCodes.push("CUSTOMS_RELEASE_REQUIRED");
      gates.push({
        gate: "CUSTOMS_CBAM_GATE",
        status: "BLOCKED",
        code: "CUSTOMS_RELEASE_REQUIRED",
        message: `Free-circulation discharge (${input.dischargeRegime}) requires a linked shipment passing ADR 0086 Customs & EU CBAM release readiness.`,
      });
    } else if (!input.customsReleaseReadiness.canAuthorizeRelease) {
      blockingCodes.push("CUSTOMS_CBAM_BLOCKED");
      gates.push({
        gate: "CUSTOMS_CBAM_GATE",
        status: "BLOCKED",
        code: "CUSTOMS_CBAM_BLOCKED",
        message: `ADR 0086 Customs/CBAM gate blocked release: ${input.customsReleaseReadiness.blockingCodes.join(", ")}.`,
      });
    } else {
      gates.push({
        gate: "CUSTOMS_CBAM_GATE",
        status: "PASS",
        code: "ADR_0086_READY",
        message: `ADR 0086 4-gate Customs, EU CBAM, Zero-Markup, and Credit-Hold checks PASSED for shipment ${input.shipmentId}.`,
      });
    }
  } else {
    const hasMrn = Boolean(String(input.dischargeDuaMrn || "").trim());
    if (!hasMrn) {
      blockingCodes.push("DISCHARGE_MRN_REQUIRED");
      gates.push({
        gate: "CUSTOMS_CBAM_GATE",
        status: "BLOCKED",
        code: "DISCHARGE_MRN_REQUIRED",
        message: `Regime ${input.dischargeRegime} (re-export / bonded transfer) requires a valid discharge DUA/T1 MRN.`,
      });
    } else {
      gates.push({
        gate: "CUSTOMS_CBAM_GATE",
        status: "PASS",
        code: "BONDED_TRANSFER_MRN_OK",
        message: `Regime ${input.dischargeRegime} validated with MRN ${input.dischargeDuaMrn} (domestic free-circulation gate bypassed).`,
      });
    }
  }

  // Gate 4: Proration, Guarantee Credit Release & 3PL Storage Billing
  const safeReqPkgs = Math.max(0, Math.min(reqPkgs, availPkgs));
  const ratio = availPkgs > 0 ? safeReqPkgs / availPkgs : 0;
  const remainingPackages = Math.max(0, availPkgs - safeReqPkgs);
  const nextLotStatus: "PARTIALLY_DISCHARGED" | "CLOSED_DISCHARGED" =
    remainingPackages === 0 && availPkgs > 0
      ? "CLOSED_DISCHARGED"
      : "PARTIALLY_DISCHARGED";
  const movementType: "PARTIAL_DISCHARGE" | "FULL_DISCHARGE" =
    nextLotStatus === "CLOSED_DISCHARGED"
      ? "FULL_DISCHARGE"
      : "PARTIAL_DISCHARGE";

  const dischargedGrossMassKg = round2(
    Math.max(0, input.currentGrossMassKg) * ratio,
  );
  const remainingGrossMassKg = round2(
    Math.max(0, input.currentGrossMassKg - dischargedGrossMassKg),
  );
  const dischargedCustomsValueEur = round2(
    Math.max(0, input.customsValueEur) * ratio,
  );

  const proratedDutyCents = eurToCents(input.suspendedDutyEur * ratio);
  const proratedVatCents = eurToCents(input.suspendedVatEur * ratio);
  const releasedGuaranteeCreditCents =
    input.totalSuspendedDebtEur > 0
      ? eurToCents(input.totalSuspendedDebtEur * ratio)
      : proratedDutyCents + proratedVatCents;

  // Domestic taxes settle only on free-circulation regimes (4071 / DDA)
  const settledDutyCents = requiresFreeCirculationGate ? proratedDutyCents : 0;
  const settledVatCents = requiresFreeCirculationGate ? proratedVatCents : 0;
  const totalSettledTaxesCents = settledDutyCents + settledVatCents;

  gates.push({
    gate: "GUARANTEE_AND_LEDGER",
    status: "PASS",
    code: "PRORATION_COMPUTED",
    message: `Prorated release of ${(releasedGuaranteeCreditCents / 100).toFixed(2)} EUR suspended guarantee debt computed.`,
  });

  // 3PL Storage & CFS Handling Billing Math
  const inclusionMs = Date.parse(input.inclusionDateIso);
  const rawDays = Number.isFinite(inclusionMs)
    ? Math.max(1, Math.ceil((asOfMs - inclusionMs) / MS_PER_DAY))
    : 1;
  const freeStorageDays =
    typeof input.freeStorageDays === "number" &&
    Number.isFinite(input.freeStorageDays) &&
    input.freeStorageDays >= 0
      ? Math.trunc(input.freeStorageDays)
      : 5;
  const billableDays = Math.max(0, rawDays - freeStorageDays);

  const dailyRatePerPackageEur =
    typeof input.dailyRatePerPackageEur === "number" &&
    Number.isFinite(input.dailyRatePerPackageEur) &&
    input.dailyRatePerPackageEur >= 0
      ? input.dailyRatePerPackageEur
      : 1.5;
  const handlingRatePerPackageEur =
    typeof input.handlingRatePerPackageEur === "number" &&
    Number.isFinite(input.handlingRatePerPackageEur) &&
    input.handlingRatePerPackageEur >= 0
      ? input.handlingRatePerPackageEur
      : 4.0;

  const storageFeeCents = eurToCents(
    billableDays * safeReqPkgs * dailyRatePerPackageEur,
  );
  const handlingFeeCents = eurToCents(safeReqPkgs * handlingRatePerPackageEur);
  const total3plBillingCents = storageFeeCents + handlingFeeCents;

  const plannedAccruals: PlannedWmsCostAccrual[] = [];
  if (storageFeeCents > 0) {
    plannedAccruals.push({
      costCategory: "WMS_STORAGE",
      sourceType: "WMS_CFS",
      description: `Bonded 3PL Storage (${input.lotNumber}: ${safeReqPkgs} pkg × ${billableDays} billable days @ €${dailyRatePerPackageEur.toFixed(2)})`,
      amountCents: storageFeeCents,
      currency: "EUR",
    });
  }
  if (handlingFeeCents > 0) {
    plannedAccruals.push({
      costCategory: "CFS_HANDLING",
      sourceType: "WMS_CFS",
      description: `CFS Outbound Handling (${input.lotNumber}: ${safeReqPkgs} pkg @ €${handlingRatePerPackageEur.toFixed(2)})`,
      amountCents: handlingFeeCents,
      currency: "EUR",
    });
  }

  const canAuthorizeDischarge = blockingCodes.length === 0;

  return {
    lotId: input.lotId,
    lotNumber: input.lotNumber,
    dischargeRegime: input.dischargeRegime,
    requiresFreeCirculationGate,
    overallStatus: canAuthorizeDischarge ? "READY" : "BLOCKED",
    canAuthorizeDischarge,
    blockingCodes,
    gates,
    proration: {
      requestedPackages: safeReqPkgs,
      remainingPackages,
      nextLotStatus,
      movementType,
      dischargedGrossMassKg,
      remainingGrossMassKg,
      dischargedCustomsValueEur,
      settledDutyCents,
      settledVatCents,
      totalSettledTaxesCents,
      releasedGuaranteeCreditCents,
    },
    storageBilling: {
      stayDays: rawDays,
      freeStorageDays,
      billableDays,
      dailyRatePerPackageEur,
      handlingRatePerPackageEur,
      storageFeeCents,
      handlingFeeCents,
      total3plBillingCents,
      currency: "EUR",
    },
    plannedAccruals,
  };
}
