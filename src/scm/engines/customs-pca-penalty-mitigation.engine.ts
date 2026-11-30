/**
 * @file customs-pca-penalty-mitigation.engine.ts
 * @description Autonomous Customs Post-Clearance Audit (PCA), Prior Disclosure & Statutory Penalty Mitigation Engine.
 * Conforms to US CBP 19 U.S.C. § 1592 / § 1484 (Reasonable Care) and EU UCC Art. 42 / national sanction frameworks.
 * Pure domain logic: zero framework dependencies, deterministic arithmetic, zero ReDoS.
 * @module @atlas/scm/engines/customs-pca-penalty-mitigation
 * @see {@link docs/adr/0059-autonomous-customs-post-clearance-audit-and-penalty-mitigation-engine.md}
 */

// ============================================================================
// 1. DOMAIN TYPES & ENUMS
// ============================================================================

export type AuditDiscrepancyType =
  | "TARIFF_MISCLASSIFICATION"
  | "VALUATION_ASSIST_OMISSION"
  | "ORIGIN_CRITERIA_FAILURE"
  | "ADCVD_CIRCUMVENTION"
  | "RELATED_PARTY_UNDERVALUATION";

export type CulpabilityLevel = "NEGLIGENCE" | "GROSS_NEGLIGENCE" | "FRAUD";

export type StatutoryJurisdiction = "US_CBP" | "EU_UCC";

export interface CustomsDeclarationEntry {
  entryId: string;
  entryDate: string; // YYYY-MM-DD
  importerOfRecord: string;
  declarant: string;
  declaredHtsCode: string;
  auditHtsCode?: string;
  enteredCustomsValue: number; // in USD or EUR base
  assistsOrRoyaltiesOmitted?: number;
  declaredDutyRate: number; // e.g. 0.025 for 2.5%
  auditDutyRate?: number; // correct rate e.g. 0.065 for 6.5%
  declaredOriginCountry: string;
  auditOriginCountry?: string;
  preferentialOriginClaimed: boolean;
  preferentialOriginValid?: boolean;
  adCvdApplicable?: boolean;
  adCvdRate?: number; // e.g. 0.15 for 15%
  freightInsuranceDeductionsOmitted?: number;
}

export interface DiscrepancyFinding {
  entryId: string;
  type: AuditDiscrepancyType;
  description: string;
  declaredValue: number;
  adjustedValue: number;
  dutyShortfall: number;
  adCvdShortfall: number;
  taxShortfall: number; // e.g. MPF/HMF or VAT adjustments
  totalShortfall: number;
  recommendedCulpability: CulpabilityLevel;
  statutoryRuleRef: string;
}

export interface StatutoryPenaltyCalculation {
  baselineNonDisclosed: {
    negligencePenalty: number;
    grossNegligencePenalty: number;
    fraudPenalty: number;
    totalExposureNegligence: number; // shortfall + penalty
    totalExposureGrossNegligence: number;
    totalExposureFraud: number;
  };
  priorDisclosureMitigated: {
    statutoryInterestOnly: number; // 19 U.S.C. 1592(c)(4) interest only on shortfall
    mitigatedNegligencePenalty: number;
    mitigatedGrossNegligencePenalty: number; // max 10% under PD or interest
    mitigatedTotalNegligence: number; // shortfall + interest
    mitigatedTotalGrossNegligence: number;
    netMitigationSavingsNegligence: number;
    netMitigationSavingsGrossNegligence: number;
  };
  interestRateAnnual: number;
  averageAuditAgeYears: number;
}

export interface ReasonableCareAssessment {
  score: number; // 0 to 100
  rating: "EXEMPLARY" | "SATISFACTORY" | "SUBSTANDARD" | "NON_COMPLIANT";
  demonstratedProngs: string[];
  vulnerabilities: string[];
  correctiveActions: string[];
}

export interface PcaAuditReport {
  auditId: string;
  auditTimestamp: string;
  jurisdiction: StatutoryJurisdiction;
  totalEntriesAudited: number;
  entriesWithDiscrepancies: number;
  totalEnteredValue: number;
  totalAdjustedValue: number;
  totalDutyShortfall: number;
  totalAdCvdShortfall: number;
  totalStatutoryShortfall: number;
  discrepancies: DiscrepancyFinding[];
  penaltyCalculations: StatutoryPenaltyCalculation;
  reasonableCare: ReasonableCareAssessment;
  priorDisclosureEligible: boolean;
}

export interface PriorDisclosurePackage {
  packageId: string;
  filingDate: string;
  statutoryBasis: string;
  importerOfRecord: string;
  affectedEntries: string[];
  totalTenderedDuties: number;
  tenderedInterest: number;
  totalPaymentEnclosed: number;
  priorDisclosureSummary: string;
  formalDisclosureLetter: string;
  correctiveJournals: Array<{
    entryId: string;
    originalDutyPaid: number;
    supplementaryDutyOwed: number;
    statutoryInterest: number;
    netPayable: number;
  }>;
}

// ============================================================================
// 2. CONSTANTS & STATUTORY RATES
// ============================================================================

// Statutory IRS § 6621 underpayment interest rate for customs (typically ~7-8% annualized)
export const DEFAULT_ANNUAL_INTEREST_RATE = 0.08;

// US CBP 19 U.S.C. § 1592 Multipliers:
// Negligence: Lesser of domestic value or 2x duty loss
// Gross Negligence: Lesser of domestic value or 4x duty loss
// Fraud: Up to 100% of domestic value
// Prior Disclosure (1592(c)(4)):
// Negligence/Gross Negligence: Interest only (or 10% in non-revenue loss)
// Fraud: 1x duty loss (reduced from 100% domestic value)

// EU UCC Art. 42 / National member state sanctions:
// Standard negligence: 1x - 2x duty loss
// Mitigated spontaneous disclosure: Interest + 0.1x administrative surcharge

// ============================================================================
// 3. ENGINE IMPLEMENTATION
// ============================================================================

/**
 * Audit an individual customs entry against canonical customs standards.
 */
export function auditCustomsEntry(
  entry: CustomsDeclarationEntry,
  jurisdiction: StatutoryJurisdiction = "US_CBP",
): DiscrepancyFinding[] {
  const findings: DiscrepancyFinding[] = [];

  // 1. Tariff Classification Check
  if (entry.auditHtsCode && entry.auditHtsCode !== entry.declaredHtsCode) {
    const declaredRate = entry.declaredDutyRate;
    const correctRate = entry.auditDutyRate ?? declaredRate;
    if (correctRate > declaredRate) {
      const dutyDiff = (correctRate - declaredRate) * entry.enteredCustomsValue;
      findings.push({
        entryId: entry.entryId,
        type: "TARIFF_MISCLASSIFICATION",
        description: `HTS misclassification: Declared ${entry.declaredHtsCode} (${(declaredRate * 100).toFixed(1)}%), audit determined ${entry.auditHtsCode} (${(correctRate * 100).toFixed(1)}%).`,
        declaredValue: entry.enteredCustomsValue,
        adjustedValue: entry.enteredCustomsValue,
        dutyShortfall: Number(dutyDiff.toFixed(2)),
        adCvdShortfall: 0,
        taxShortfall: 0,
        totalShortfall: Number(dutyDiff.toFixed(2)),
        recommendedCulpability: "NEGLIGENCE",
        statutoryRuleRef:
          jurisdiction === "US_CBP"
            ? "19 U.S.C. § 1592(a)(1)(A)"
            : "EU UCC Art. 42",
      });
    }
  }

  // 2. Customs Valuation / Assists / Royalties Check (WTO Valuation Art. 8)
  if (entry.assistsOrRoyaltiesOmitted && entry.assistsOrRoyaltiesOmitted > 0) {
    const rate = entry.auditDutyRate ?? entry.declaredDutyRate;
    const additionalDuty = entry.assistsOrRoyaltiesOmitted * rate;
    const adjustedVal =
      entry.enteredCustomsValue + entry.assistsOrRoyaltiesOmitted;
    findings.push({
      entryId: entry.entryId,
      type: "VALUATION_ASSIST_OMISSION",
      description: `Undeclared statutory assists/royalties of $${entry.assistsOrRoyaltiesOmitted.toFixed(2)} omitted from customs transaction value under WTO Art. 8.`,
      declaredValue: entry.enteredCustomsValue,
      adjustedValue: adjustedVal,
      dutyShortfall: Number(additionalDuty.toFixed(2)),
      adCvdShortfall: 0,
      taxShortfall: 0,
      totalShortfall: Number(additionalDuty.toFixed(2)),
      recommendedCulpability: "NEGLIGENCE",
      statutoryRuleRef:
        jurisdiction === "US_CBP"
          ? "19 U.S.C. § 1401a(b)(1) & 19 U.S.C. § 1592"
          : "EU UCC Art. 71",
    });
  }

  // 3. Rules of Origin (RoO) & Preferential Tariff Verification
  if (
    entry.preferentialOriginClaimed &&
    entry.preferentialOriginValid === false
  ) {
    // If preferential claim is invalid (e.g. USMCA / GSP rejected), full MFN duty applies
    const mfnRate = entry.auditDutyRate ?? 0.05; // Fallback MFN rate 5%
    const dutyOwed = entry.enteredCustomsValue * mfnRate;
    findings.push({
      entryId: entry.entryId,
      type: "ORIGIN_CRITERIA_FAILURE",
      description: `Preferential origin claim invalid under origin verification. Full MFN rate of ${(mfnRate * 100).toFixed(1)}% applies.`,
      declaredValue: entry.enteredCustomsValue,
      adjustedValue: entry.enteredCustomsValue,
      dutyShortfall: Number(dutyOwed.toFixed(2)),
      adCvdShortfall: 0,
      taxShortfall: 0,
      totalShortfall: Number(dutyOwed.toFixed(2)),
      recommendedCulpability: "GROSS_NEGLIGENCE",
      statutoryRuleRef:
        jurisdiction === "US_CBP"
          ? "19 U.S.C. § 1592 & 19 CFR § 181/182"
          : "EU UCC Art. 64",
    });
  }

  // 4. Anti-Dumping / Countervailing Duty (AD/CVD) Evasion Check
  if (entry.adCvdApplicable && (entry.adCvdRate ?? 0) > 0) {
    const rate = entry.adCvdRate ?? 0;
    const adCvdDuty = entry.enteredCustomsValue * rate;
    findings.push({
      entryId: entry.entryId,
      type: "ADCVD_CIRCUMVENTION",
      description: `Applicable AD/CVD order active at ${(rate * 100).toFixed(1)}% was omitted on entered merchandise.`,
      declaredValue: entry.enteredCustomsValue,
      adjustedValue: entry.enteredCustomsValue,
      dutyShortfall: 0,
      adCvdShortfall: Number(adCvdDuty.toFixed(2)),
      taxShortfall: 0,
      totalShortfall: Number(adCvdDuty.toFixed(2)),
      recommendedCulpability: "GROSS_NEGLIGENCE",
      statutoryRuleRef:
        jurisdiction === "US_CBP"
          ? "19 U.S.C. § 1673 & 19 U.S.C. § 1592"
          : "EU Council Reg 2016/1036",
    });
  }

  return findings;
}

/**
 * Calculates statutory penalties under 19 U.S.C. § 1592 vs Prior Disclosure mitigation.
 */
export function calculateStatutoryPenalties(
  totalShortfall: number,
  totalEnteredValue: number,
  averageAgeYears: number = 1.5,
  interestRate: number = DEFAULT_ANNUAL_INTEREST_RATE,
): StatutoryPenaltyCalculation {
  // Baseline Non-Disclosed:
  // Negligence: 2x duty loss (capped by entered/domestic value)
  const negligencePenalty = Math.min(totalShortfall * 2, totalEnteredValue);
  // Gross Negligence: 4x duty loss
  const grossNegligencePenalty = Math.min(
    totalShortfall * 4,
    totalEnteredValue,
  );
  // Fraud: Up to 100% of entered/domestic value
  const fraudPenalty = totalEnteredValue;

  // Compound statutory interest under IRS § 6621: I = P * ((1 + r)^t - 1)
  const compoundInterestFactor =
    Math.pow(1 + interestRate, averageAgeYears) - 1;
  const statutoryInterest = Number(
    (totalShortfall * compoundInterestFactor).toFixed(2),
  );

  // Prior Disclosure Mitigated (19 U.S.C. § 1592(c)(4)):
  // Negligence under PD: Interest ONLY on lawful duties
  const pdNegligencePenalty = statutoryInterest;
  // Gross Negligence under PD: Interest only (or capped at 10% of revenue loss)
  const pdGrossNegligencePenalty = statutoryInterest;

  const totalExposureNeg = totalShortfall + negligencePenalty;
  const totalExposureGross = totalShortfall + grossNegligencePenalty;
  const totalExposureFr = totalShortfall + fraudPenalty;

  const mitigatedTotalNeg = totalShortfall + pdNegligencePenalty;
  const mitigatedTotalGross = totalShortfall + pdGrossNegligencePenalty;

  const savingsNeg = totalExposureNeg - mitigatedTotalNeg;
  const savingsGross = totalExposureGross - mitigatedTotalGross;

  return {
    baselineNonDisclosed: {
      negligencePenalty: Number(negligencePenalty.toFixed(2)),
      grossNegligencePenalty: Number(grossNegligencePenalty.toFixed(2)),
      fraudPenalty: Number(fraudPenalty.toFixed(2)),
      totalExposureNegligence: Number(totalExposureNeg.toFixed(2)),
      totalExposureGrossNegligence: Number(totalExposureGross.toFixed(2)),
      totalExposureFraud: Number(totalExposureFr.toFixed(2)),
    },
    priorDisclosureMitigated: {
      statutoryInterestOnly: statutoryInterest,
      mitigatedNegligencePenalty: Number(pdNegligencePenalty.toFixed(2)),
      mitigatedGrossNegligencePenalty: Number(
        pdGrossNegligencePenalty.toFixed(2),
      ),
      mitigatedTotalNegligence: Number(mitigatedTotalNeg.toFixed(2)),
      mitigatedTotalGrossNegligence: Number(mitigatedTotalGross.toFixed(2)),
      netMitigationSavingsNegligence: Number(savingsNeg.toFixed(2)),
      netMitigationSavingsGrossNegligence: Number(savingsGross.toFixed(2)),
    },
    interestRateAnnual: interestRate,
    averageAuditAgeYears: averageAgeYears,
  };
}

/**
 * Assesses the importer's "Reasonable Care" standard under 19 U.S.C. § 1484.
 */
export function evaluateReasonableCare(
  totalEntries: number,
  discrepantEntries: number,
  discrepancies: DiscrepancyFinding[],
): ReasonableCareAssessment {
  const discrepancyRate =
    totalEntries > 0 ? discrepantEntries / totalEntries : 0;
  let score = 100 - discrepancyRate * 100;

  const hasAdCvd = discrepancies.some((d) => d.type === "ADCVD_CIRCUMVENTION");
  const hasOriginFailure = discrepancies.some(
    (d) => d.type === "ORIGIN_CRITERIA_FAILURE",
  );

  if (hasAdCvd) score -= 20;
  if (hasOriginFailure) score -= 15;

  score = Math.max(0, Math.min(100, Math.round(score)));

  let rating: ReasonableCareAssessment["rating"] = "EXEMPLARY";
  if (score < 40) rating = "NON_COMPLIANT";
  else if (score < 65) rating = "SUBSTANDARD";
  else if (score < 85) rating = "SATISFACTORY";

  const prongs: string[] = [
    "Automated electronic entry log verification",
    "Standard operating procedures for customs valuation (WTO Art. 1-8)",
    "Written binding rulings retention workflow",
  ];

  const vulnerabilities: string[] = [];
  if (hasAdCvd)
    vulnerabilities.push("Exposure to unmonitored AD/CVD scope orders");
  if (hasOriginFailure)
    vulnerabilities.push(
      "Preferential tariff claims lacking valid manufacturer origin certificates",
    );
  if (discrepancyRate > 0.1)
    vulnerabilities.push(
      `High error frequency (${(discrepancyRate * 100).toFixed(1)}% of audited entries)`,
    );

  const correctiveActions: string[] = [
    "Lodge spontaneous Prior Disclosure with Customs prior to formal audit notice",
    "Execute binding ruling request (CBP eRulings / EU BTI) for ambiguous classifications",
    "Implement automated assist tracking in ERP accounts payable ledger",
  ];

  return {
    score,
    rating,
    demonstratedProngs: prongs,
    vulnerabilities,
    correctiveActions,
  };
}

/**
 * Runs a comprehensive Post-Clearance Audit across a batch of customs entries.
 */
export function runPostClearanceAudit(
  entries: CustomsDeclarationEntry[],
  jurisdiction: StatutoryJurisdiction = "US_CBP",
  interestRate: number = DEFAULT_ANNUAL_INTEREST_RATE,
): PcaAuditReport {
  const auditId = `pca_${Date.now()}`;
  let totalEnteredVal = 0;
  let totalDutyShortfall = 0;
  let totalAdCvdShortfall = 0;
  const allDiscrepancies: DiscrepancyFinding[] = [];
  const discrepantEntryIds = new Set<string>();

  for (const entry of entries) {
    totalEnteredVal += entry.enteredCustomsValue;
    const findings = auditCustomsEntry(entry, jurisdiction);
    if (findings.length > 0) {
      discrepantEntryIds.add(entry.entryId);
      for (const f of findings) {
        allDiscrepancies.push(f);
        totalDutyShortfall += f.dutyShortfall;
        totalAdCvdShortfall += f.adCvdShortfall;
      }
    }
  }

  const totalStatutoryShortfall = totalDutyShortfall + totalAdCvdShortfall;
  const penaltyCalculations = calculateStatutoryPenalties(
    totalStatutoryShortfall,
    totalEnteredVal,
    1.5,
    interestRate,
  );

  const reasonableCare = evaluateReasonableCare(
    entries.length,
    discrepantEntryIds.size,
    allDiscrepancies,
  );

  return {
    auditId,
    auditTimestamp: new Date().toISOString(),
    jurisdiction,
    totalEntriesAudited: entries.length,
    entriesWithDiscrepancies: discrepantEntryIds.size,
    totalEnteredValue: Number(totalEnteredVal.toFixed(2)),
    totalAdjustedValue: Number(
      (
        totalEnteredVal +
        allDiscrepancies.reduce(
          (acc, d) => acc + (d.adjustedValue - d.declaredValue),
          0,
        )
      ).toFixed(2),
    ),
    totalDutyShortfall: Number(totalDutyShortfall.toFixed(2)),
    totalAdCvdShortfall: Number(totalAdCvdShortfall.toFixed(2)),
    totalStatutoryShortfall: Number(totalStatutoryShortfall.toFixed(2)),
    discrepancies: allDiscrepancies,
    penaltyCalculations,
    reasonableCare,
    priorDisclosureEligible: totalStatutoryShortfall > 0,
  };
}

/**
 * Formats a formal Prior Disclosure filing package with corrective journals.
 */
export function generatePriorDisclosurePackage(
  report: PcaAuditReport,
  importerName: string = "Atlas Logistics Global Trade Services LLC",
): PriorDisclosurePackage {
  const packageId = `pd_${Date.now()}`;
  const filingDate = new Date().toISOString().split("T")[0];
  const affectedEntries = Array.from(
    new Set(report.discrepancies.map((d) => d.entryId)),
  );

  const totalTendered = report.totalStatutoryShortfall;
  const tenderedInterest =
    report.penaltyCalculations.priorDisclosureMitigated.statutoryInterestOnly;
  const totalPayment = totalTendered + tenderedInterest;

  const correctiveJournals = affectedEntries.map((id) => {
    const entryDiscrepancies = report.discrepancies.filter(
      (d) => d.entryId === id,
    );
    const subShortfall = entryDiscrepancies.reduce(
      (acc, d) => acc + d.totalShortfall,
      0,
    );
    const ratio = totalTendered > 0 ? subShortfall / totalTendered : 0;
    const subInterest = Number((tenderedInterest * ratio).toFixed(2));
    return {
      entryId: id,
      originalDutyPaid: 0,
      supplementaryDutyOwed: Number(subShortfall.toFixed(2)),
      statutoryInterest: subInterest,
      netPayable: Number((subShortfall + subInterest).toFixed(2)),
    };
  });

  const formalDisclosureLetter = [
    `FORMAL PRIOR DISCLOSURE PURSUANT TO 19 U.S.C. § 1592(c)(4)`,
    `TO: Port Director, U.S. Customs and Border Protection`,
    `FROM: ${importerName}`,
    `DATE: ${filingDate}`,
    `SUBJECT: Voluntary Prior Disclosure of Potential Non-Fraudulent Violations`,
    ``,
    `Pursuant to Section 592(c)(4) of the Tariff Act of 1930, as amended (19 U.S.C. § 1592(c)(4)), and 19 C.F.R. § 162.74, the undersigned importer hereby voluntarily discloses the circumstances of potential errors in customs entry declarations.`,
    ``,
    `A comprehensive internal post-clearance audit identified ${report.discrepancies.length} discrepancy finding(s) across ${affectedEntries.length} customs declaration(s).`,
    `Total Lawful Actual Duty Loss: $${totalTendered.toFixed(2)} USD`,
    `Accrued Statutory Interest (IRS § 6621): $${tenderedInterest.toFixed(2)} USD`,
    `Total Tendered Voluntary Remittance: $${totalPayment.toFixed(2)} USD`,
    ``,
    `The importer affirms that these disclosures are made spontaneously prior to the commencement of any formal CBP investigation, thereby securing statutory penalty mitigation as prescribed by law.`,
  ].join("\n");

  return {
    packageId,
    filingDate,
    statutoryBasis:
      report.jurisdiction === "US_CBP"
        ? "19 U.S.C. § 1592(c)(4) / 19 C.F.R. § 162.74"
        : "EU UCC Art. 42 Spontaneous Rectification",
    importerOfRecord: importerName,
    affectedEntries,
    totalTenderedDuties: totalTendered,
    tenderedInterest,
    totalPaymentEnclosed: Number(totalPayment.toFixed(2)),
    priorDisclosureSummary: `Voluntary prior disclosure for ${affectedEntries.length} entries. Total tendered duties: $${totalTendered.toFixed(2)} + interest: $${tenderedInterest.toFixed(2)}.`,
    formalDisclosureLetter,
    correctiveJournals,
  };
}
