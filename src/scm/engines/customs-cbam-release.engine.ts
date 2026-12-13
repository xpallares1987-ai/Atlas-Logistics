/**
 * @file customs-cbam-release.engine.ts
 * @description Pure domain engine for ADR 0086 Customs & EU CBAM Automated Duty Accrual,
 * Annex I CN Verification, Zero-Markup Disbursement Validation, and Cargo Release Readiness.
 *
 * Strictly framework-independent: zero Drizzle, libSQL, or Fastify imports.
 * @module scm/engines/customs-cbam-release
 * @see docs/adr/0086-customs-cbam-duty-accrual-and-cargo-release-cohesion.md
 */

// ==== 1. DOMAIN TYPES ====

export type CbamSector =
  | "CEMENT"
  | "ELECTRICITY"
  | "FERTILIZERS"
  | "IRON_STEEL"
  | "ALUMINIUM"
  | "HYDROGEN";

export interface CbamSectorRule {
  sector: CbamSector;
  includesIndirectEmissions: boolean;
  unit: "TONNES" | "MWH";
  defaultValueMarkupRate: number;
  deMinimis50tExemptEligible: boolean;
}

export interface CbamCertificateCalculationInput {
  taricCode: string;
  quantity: number; // Net mass in tonnes (M) or energy in MWh for electricity
  directEmissionFactor: number; // EE_dir (tCO2e/t) or EF_elec (tCO2/MWh)
  indirectEmissionFactor?: number; // EE_ind (tCO2e/t), applied only for CEMENT & FERTILIZERS
  precursorEmissionsPerUnit?: number; // Complex good precursor sum / total production
  useDefaultFactors?: boolean; // Triggers 1% mark-up on FERTILIZERS
  euEtsBenchmark?: number; // EU ETS product benchmark (tCO2e/unit)
  reportingYear?: number; // Defaults to 2026 (FAA factor 0.975)
  foreignCarbonPricePaidEurPerUnit?: number; // Effective carbon price paid in origin country (EUR/unit)
  cbamCertPriceEur: number; // Average CBAM certificate price (EUR/tCO2e)
}

export interface CbamCertificateCalculationResult {
  sector: CbamSector;
  unit: "TONNES" | "MWH";
  includesIndirectEmissions: boolean;
  deMinimis50tExemptEligible: boolean;
  specificEmissions: number;
  faaAdjustment: number;
  cpOriginTco2e: number;
  certificatesRequired: number;
  netLiabilityCents: number;
}

export type ReleaseGateKey =
  | "CUSTOMS_CLEARANCE"
  | "CBAM_CN_VERIFICATION"
  | "ZERO_MARKUP_DISBURSEMENTS"
  | "CREDIT_HOLD";

export type ReleaseGateStatus = "PASS" | "BLOCKED" | "NOT_APPLICABLE";

export interface ReleaseGateEvaluation {
  gate: ReleaseGateKey;
  status: ReleaseGateStatus;
  code: string;
  message: string;
}

export interface CustomsClearanceInput {
  id: string;
  clearanceNumber: string;
  mrn: string;
  taricCode: string;
  status: string;
  routingChannel: string;
  assessedDutyEur: number;
  assessedVatEur: number;
  totalDisbursementEur: number;
  isCbamApplicable: boolean;
  cbamDeclarationLineId: string | null;
}

export interface CustomsDisbursementInput {
  id: string;
  clearanceId: string;
  disbursementType: string;
  incurredCostEur: number;
  billedRevenueEur: number;
  markupEur: number;
  isZeroMarkupValidated: boolean;
}

export interface CbamDeclarationLineInput {
  id: string;
  duaBox33HsCode: string;
  totalLineEmissionsTco2e: number;
  lineNetLiabilityEur: number;
}

export interface PlannedCostAccrual {
  costCategory: "CUSTOMS_DUTY" | "CBAM_LIABILITY";
  sourceType: "CUSTOMS_CLEARANCE";
  sourceEntityId: string;
  description: string;
  amountCents: number;
  currency: "EUR";
}

export interface EvaluateCargoReleaseInput {
  shipmentId: string;
  companyId: string;
  clearances: readonly CustomsClearanceInput[];
  disbursements: readonly CustomsDisbursementInput[];
  cbamCatalogCnCodes: readonly string[];
  cbamLines: readonly CbamDeclarationLineInput[];
  eexCarbonPriceEur: number | null;
  creditHoldStatus: "CLEAR" | "ON_HOLD" | "OVERRIDE";
  creditHoldReason: string | null;
}

export interface CargoReleaseAssessment {
  shipmentId: string;
  companyId: string;
  overallStatus: "READY" | "BLOCKED";
  canAuthorizeRelease: boolean;
  blockingCodes: string[];
  gates: ReleaseGateEvaluation[];
  cbamRequired: boolean;
  matchedCbamCnCodes: string[];
  plannedAccruals: PlannedCostAccrual[];
  totals: {
    dutyAndVatCents: number;
    cbamLiabilityCents: number;
    totalLandedComplianceCents: number;
    currency: "EUR";
  };
}

// ==== 2. HELPERS ====

const RELEASED_CLEARANCE_STATUSES = new Set(["LEVANTE_RELEASED", "DISCHARGED"]);

function normalizeCnCode(code: string): string {
  return String(code || "")
    .replace(/[^0-9]/g, "")
    .trim();
}

function eurToCents(eur: number): number {
  if (!Number.isFinite(eur) || eur <= 0) return 0;
  return Math.round(eur * 100);
}

/**
 * Official EU ETS Free Allocation Adjustment (FAA) CBAM phase-in factors
 * (Regulation (EU) 2023/956 Art. 31): 97.5% in 2026 tapering to 0% in 2034.
 */
export const CBAM_FAA_PHASE_IN_FACTORS: Readonly<Record<number, number>> = {
  2026: 0.975,
  2027: 0.95,
  2028: 0.9,
  2029: 0.775,
  2030: 0.515,
  2031: 0.39,
  2032: 0.265,
  2033: 0.14,
  2034: 0.0,
};

/**
 * Resolves the statutory EU Reg. 2023/956 Annex I / Annex II CBAM sector rule
 * from a TARIC / CN code, honoring explicit exclusions (e.g. 3105 60 00).
 */
export function resolveCbamAnnexISector(
  taricCode: string,
): CbamSectorRule | null {
  const clean = normalizeCnCode(taricCode);
  if (clean.length < 4) return null;

  const p4 = Number(clean.slice(0, 4));
  const p8 = clean.slice(0, 8);

  // Cement: 2507 00 80, 2523*
  if (p8.startsWith("25070080") || p4 === 2523) {
    return {
      sector: "CEMENT",
      includesIndirectEmissions: true,
      unit: "TONNES",
      defaultValueMarkupRate: 0,
      deMinimis50tExemptEligible: true,
    };
  }

  // Electricity: 2716 00 00 (measured in MWh, no 50t de minimis)
  if (p8.startsWith("27160000") || p4 === 2716) {
    return {
      sector: "ELECTRICITY",
      includesIndirectEmissions: false,
      unit: "MWH",
      defaultValueMarkupRate: 0,
      deMinimis50tExemptEligible: false,
    };
  }

  // Hydrogen: 2804 10 00 (Direct only, NO 50t/year de minimis exemption)
  if (p8.startsWith("28041000")) {
    return {
      sector: "HYDROGEN",
      includesIndirectEmissions: false,
      unit: "TONNES",
      defaultValueMarkupRate: 0,
      deMinimis50tExemptEligible: false,
    };
  }

  // Fertilizers: 2808 00 00, 2814, 2834 21 00, 3102, 3105 (EXCEPT 3105 60 00)
  if (p8.startsWith("31056000")) {
    return null;
  }
  if (
    p8.startsWith("28080000") ||
    p4 === 2814 ||
    p8.startsWith("28342100") ||
    p4 === 3102 ||
    p4 === 3105
  ) {
    return {
      sector: "FERTILIZERS",
      includesIndirectEmissions: true,
      unit: "TONNES",
      defaultValueMarkupRate: 0.01, // 1% mark-up on default values
      deMinimis50tExemptEligible: true,
    };
  }

  // Iron & Steel: 2601 12 00, 7201-7229, 7301-7311, 7318, 7326 (Direct only)
  if (
    p8.startsWith("26011200") ||
    (p4 >= 7201 && p4 <= 7229) ||
    (p4 >= 7301 && p4 <= 7311) ||
    p4 === 7318 ||
    p4 === 7326
  ) {
    return {
      sector: "IRON_STEEL",
      includesIndirectEmissions: false,
      unit: "TONNES",
      defaultValueMarkupRate: 0,
      deMinimis50tExemptEligible: true,
    };
  }

  // Aluminium: 7601, 7603-7616 (Direct only incl. PFCs)
  if (p4 === 7601 || (p4 >= 7603 && p4 <= 7616)) {
    return {
      sector: "ALUMINIUM",
      includesIndirectEmissions: false,
      unit: "TONNES",
      defaultValueMarkupRate: 0,
      deMinimis50tExemptEligible: true,
    };
  }

  return null;
}

/**
 * Computes EU Reg. 2023/956 Annex II CBAM certificates and integer-cent EUR liability:
 * Cert = max(0, SpecificEmissions - FAA - CP_origin) * Quantity
 */
export function calculateCbamCertificatesAndLiability(
  input: CbamCertificateCalculationInput,
): CbamCertificateCalculationResult | null {
  const rule = resolveCbamAnnexISector(input.taricCode);
  if (!rule) return null;

  const qty =
    Number.isFinite(input.quantity) && input.quantity > 0 ? input.quantity : 0;
  const direct =
    Number.isFinite(input.directEmissionFactor) &&
    input.directEmissionFactor > 0
      ? input.directEmissionFactor
      : 0;
  const indirect =
    rule.includesIndirectEmissions &&
    Number.isFinite(input.indirectEmissionFactor ?? 0) &&
    (input.indirectEmissionFactor ?? 0) > 0
      ? (input.indirectEmissionFactor ?? 0)
      : 0;
  const precursors =
    Number.isFinite(input.precursorEmissionsPerUnit ?? 0) &&
    (input.precursorEmissionsPerUnit ?? 0) > 0
      ? (input.precursorEmissionsPerUnit ?? 0)
      : 0;

  let specificEmissions = direct + indirect + precursors;
  if (input.useDefaultFactors && rule.defaultValueMarkupRate > 0) {
    specificEmissions *= 1 + rule.defaultValueMarkupRate;
  }

  const year = input.reportingYear ?? 2026;
  const phaseInFactor =
    year >= 2034
      ? 0
      : (CBAM_FAA_PHASE_IN_FACTORS[year] ?? CBAM_FAA_PHASE_IN_FACTORS[2026]);
  const benchmark =
    Number.isFinite(input.euEtsBenchmark ?? 0) &&
    (input.euEtsBenchmark ?? 0) > 0
      ? (input.euEtsBenchmark ?? 0)
      : 0;
  const faaAdjustment = benchmark * phaseInFactor;

  const certPrice =
    Number.isFinite(input.cbamCertPriceEur) && input.cbamCertPriceEur > 0
      ? input.cbamCertPriceEur
      : 0;
  const foreignPaid =
    Number.isFinite(input.foreignCarbonPricePaidEurPerUnit ?? 0) &&
    (input.foreignCarbonPricePaidEurPerUnit ?? 0) > 0
      ? (input.foreignCarbonPricePaidEurPerUnit ?? 0)
      : 0;
  const cpOriginTco2e = certPrice > 0 ? foreignPaid / certPrice : 0;

  const netSpecific = Math.max(
    0,
    specificEmissions - faaAdjustment - cpOriginTco2e,
  );
  const certificatesRequired = netSpecific * qty;
  const netLiabilityCents = eurToCents(certificatesRequired * certPrice);

  return {
    sector: rule.sector,
    unit: rule.unit,
    includesIndirectEmissions: rule.includesIndirectEmissions,
    deMinimis50tExemptEligible: rule.deMinimis50tExemptEligible,
    specificEmissions,
    faaAdjustment,
    cpOriginTco2e,
    certificatesRequired,
    netLiabilityCents,
  };
}

/**
 * Checks whether a declared TARIC / HS code matches any EU CBAM Annex I CN code prefix
 * (either via the statutory Annex I rule set or the live DB `cbam_goods_catalog`),
 * while respecting statutory exclusions like `3105 60 00`.
 */
export function isTaricCoveredByCbam(
  taricCode: string,
  catalogCnCodes: readonly string[],
): boolean {
  const cleanTaric = normalizeCnCode(taricCode);
  if (cleanTaric.length < 4) return false;
  // Statutory exclusion: mineral/chemical fertilizers containing phosphorus & potassium (3105 60 00)
  if (cleanTaric.startsWith("31056000")) return false;
  if (resolveCbamAnnexISector(cleanTaric) !== null) return true;
  for (const rawCn of catalogCnCodes) {
    const cleanCn = normalizeCnCode(rawCn);
    if (cleanCn.length >= 4 && cleanTaric.startsWith(cleanCn)) {
      return true;
    }
  }
  return false;
}

// ==== 3. 4-GATE RELEASE READINESS EVALUATOR ====

/**
 * Evaluates all 4 ADR 0086 cargo release gates and computes deterministic
 * integer-cent Job P&L accruals (`CUSTOMS_DUTY` + `CBAM_LIABILITY`).
 */
export function evaluateCargoReleaseReadiness(
  input: EvaluateCargoReleaseInput,
): CargoReleaseAssessment {
  const gates: ReleaseGateEvaluation[] = [];
  const blockingCodes: string[] = [];

  // Gate 1: Customs Clearance (DUA / MRN + LEVANTE_RELEASED or DISCHARGED)
  const activeClearances = input.clearances.filter(
    (c) => String(c.status || "").toUpperCase() !== "CANCELLED",
  );
  const releasedClearances = activeClearances.filter(
    (c) =>
      RELEASED_CLEARANCE_STATUSES.has(String(c.status || "").toUpperCase()) &&
      Boolean(String(c.mrn || "").trim()),
  );

  if (activeClearances.length === 0) {
    blockingCodes.push("CUSTOMS_CLEARANCE_MISSING");
    gates.push({
      gate: "CUSTOMS_CLEARANCE",
      status: "BLOCKED",
      code: "CUSTOMS_CLEARANCE_MISSING",
      message: "No active customs clearance (DUA/MRN) linked to shipment.",
    });
  } else if (releasedClearances.length !== activeClearances.length) {
    blockingCodes.push("CUSTOMS_LEVANTE_PENDING");
    gates.push({
      gate: "CUSTOMS_CLEARANCE",
      status: "BLOCKED",
      code: "CUSTOMS_LEVANTE_PENDING",
      message: `${activeClearances.length - releasedClearances.length} customs clearance(s) have not yet reached LEVANTE_RELEASED.`,
    });
  } else {
    gates.push({
      gate: "CUSTOMS_CLEARANCE",
      status: "PASS",
      code: "CUSTOMS_RELEASED",
      message: `${releasedClearances.length} customs clearance(s) released with valid MRN.`,
    });
  }

  // Gate 2: EU CBAM Annex I CN Verification
  const matchedCbamCnCodes = [
    ...new Set(
      activeClearances
        .filter(
          (c) =>
            c.isCbamApplicable ||
            isTaricCoveredByCbam(c.taricCode, input.cbamCatalogCnCodes),
        )
        .map((c) => normalizeCnCode(c.taricCode))
        .filter(Boolean),
    ),
  ];
  const cbamRequired = matchedCbamCnCodes.length > 0;
  const verifiedCbamLines = input.cbamLines.filter(
    (line) =>
      Number.isFinite(line.totalLineEmissionsTco2e) &&
      line.totalLineEmissionsTco2e > 0,
  );

  if (!cbamRequired) {
    gates.push({
      gate: "CBAM_CN_VERIFICATION",
      status: "NOT_APPLICABLE",
      code: "CBAM_NOT_APPLICABLE",
      message: "Declared TARIC/CN codes are outside EU CBAM Annex I scope.",
    });
  } else if (verifiedCbamLines.length === 0) {
    blockingCodes.push("CBAM_DECLARATION_MISSING");
    gates.push({
      gate: "CBAM_CN_VERIFICATION",
      status: "BLOCKED",
      code: "CBAM_DECLARATION_MISSING",
      message: `CBAM Annex I CN code(s) [${matchedCbamCnCodes.join(", ")}] require a verified CBAM declaration line with embedded emissions (tCO2e).`,
    });
  } else {
    gates.push({
      gate: "CBAM_CN_VERIFICATION",
      status: "PASS",
      code: "CBAM_VERIFIED",
      message: `${verifiedCbamLines.length} CBAM declaration line(s) verified for Annex I CN code(s).`,
    });
  }

  // Gate 3: Zero-Markup Disbursement (Suplidos) Validation
  const markupViolations = input.disbursements.filter(
    (d) =>
      !d.isZeroMarkupValidated ||
      Math.abs(d.markupEur) > 0.005 ||
      Math.abs(d.billedRevenueEur - d.incurredCostEur) > 0.01,
  );

  if (markupViolations.length > 0) {
    blockingCodes.push("DISBURSEMENT_MARKUP_VIOLATION");
    gates.push({
      gate: "ZERO_MARKUP_DISBURSEMENTS",
      status: "BLOCKED",
      code: "DISBURSEMENT_MARKUP_VIOLATION",
      message: `${markupViolations.length} customs disbursement(s) violate strict zero-markup (suplidos) pass-through integrity.`,
    });
  } else {
    gates.push({
      gate: "ZERO_MARKUP_DISBURSEMENTS",
      status: "PASS",
      code: "ZERO_MARKUP_OK",
      message:
        input.disbursements.length > 0
          ? `${input.disbursements.length} customs disbursement(s) verified at 0.00 EUR markup.`
          : "No customs disbursements recorded.",
    });
  }

  // Gate 4: ADR 0085 Soft-Gate Credit Hold
  if (input.creditHoldStatus === "ON_HOLD") {
    blockingCodes.push("CREDIT_HOLD_ACTIVE");
    gates.push({
      gate: "CREDIT_HOLD",
      status: "BLOCKED",
      code: "CREDIT_HOLD_ACTIVE",
      message:
        input.creditHoldReason ||
        "Customer account is on credit hold (ADR 0085).",
    });
  } else if (input.creditHoldStatus === "OVERRIDE") {
    gates.push({
      gate: "CREDIT_HOLD",
      status: "PASS",
      code: "CREDIT_HOLD_OVERRIDDEN",
      message:
        input.creditHoldReason ||
        "Audited Finance Manager credit-hold override active.",
    });
  } else {
    gates.push({
      gate: "CREDIT_HOLD",
      status: "PASS",
      code: "CREDIT_CLEAR",
      message: "Customer credit status is CLEAR.",
    });
  }

  // Compute deterministic integer-cent Job P&L accruals
  const plannedAccruals: PlannedCostAccrual[] = [];
  let dutyAndVatCents = 0;
  let cbamLiabilityCents = 0;

  for (const clr of activeClearances) {
    const clrDisbursements = input.disbursements.filter(
      (d) => d.clearanceId === clr.id,
    );
    const disbursementCents =
      clrDisbursements.length > 0
        ? clrDisbursements.reduce(
            (sum, d) => sum + eurToCents(d.incurredCostEur),
            0,
          )
        : eurToCents(
            clr.totalDisbursementEur > 0
              ? clr.totalDisbursementEur
              : clr.assessedDutyEur + clr.assessedVatEur,
          );

    if (disbursementCents > 0) {
      dutyAndVatCents += disbursementCents;
      plannedAccruals.push({
        costCategory: "CUSTOMS_DUTY",
        sourceType: "CUSTOMS_CLEARANCE",
        sourceEntityId: clr.id,
        description: `Customs Duty/VAT Disbursement (${clr.clearanceNumber} / MRN ${clr.mrn})`,
        amountCents: disbursementCents,
        currency: "EUR",
      });
    }
  }

  if (cbamRequired && verifiedCbamLines.length > 0) {
    const fallbackEexPrice =
      input.eexCarbonPriceEur !== null &&
      Number.isFinite(input.eexCarbonPriceEur) &&
      input.eexCarbonPriceEur > 0
        ? input.eexCarbonPriceEur
        : 0;

    for (const line of verifiedCbamLines) {
      const liabilityEur =
        line.lineNetLiabilityEur > 0
          ? line.lineNetLiabilityEur
          : line.totalLineEmissionsTco2e * fallbackEexPrice;
      const lineCents = eurToCents(liabilityEur);
      if (lineCents > 0) {
        cbamLiabilityCents += lineCents;
        plannedAccruals.push({
          costCategory: "CBAM_LIABILITY",
          sourceType: "CUSTOMS_CLEARANCE",
          sourceEntityId: line.id,
          description: `EU CBAM Certificate Accrual (CN ${line.duaBox33HsCode}, ${line.totalLineEmissionsTco2e.toFixed(2)} tCO2e)`,
          amountCents: lineCents,
          currency: "EUR",
        });
      }
    }
  }

  const canAuthorizeRelease = blockingCodes.length === 0;

  return {
    shipmentId: input.shipmentId,
    companyId: input.companyId,
    overallStatus: canAuthorizeRelease ? "READY" : "BLOCKED",
    canAuthorizeRelease,
    blockingCodes,
    gates,
    cbamRequired,
    matchedCbamCnCodes,
    plannedAccruals,
    totals: {
      dutyAndVatCents,
      cbamLiabilityCents,
      totalLandedComplianceCents: dutyAndVatCents + cbamLiabilityCents,
      currency: "EUR",
    },
  };
}
