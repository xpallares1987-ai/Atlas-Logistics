/**
 * @file ftz-inventory-tariff-optimizer.engine.ts
 * @description Sovereign pure calculation engine for Foreign-Trade Zone (FTZ) & Free Zone inventory,
 * statutory customs status tracking (PF/NPF/D/ZR under 19 CFR Part 146 / UCC Arts 240-249),
 * Bill-of-Materials (BOM) inverted tariff arbitrage, scrap yield exemption, and weekly entry MPF savings.
 * @module @atlas/scm/engines/ftz-inventory-tariff-optimizer
 * @see {@link docs/adr/0054-autonomous-multimodal-ftz-inventory-and-inverted-tariff-optimizer.md}
 */

// ============================================================================
// 1. TYPES & CONTRACTS
// ============================================================================

export type FtzCustomsStatus =
  | "PRIVILEGED_FOREIGN" // PF: Duty rate and tariff classification locked at admission
  | "NON_PRIVILEGED_FOREIGN" // NPF: Duty rate evaluated on finished good upon consumption entry
  | "DOMESTIC" // D: US/EU origin or duty-paid; duty-free upon exit
  | "ZONE_RESTRICTED"; // ZR: Export or destruction only; barred from domestic entry

export interface BomComponentItem {
  componentId: string;
  description: string;
  hsCode: string;
  quantityRequired: number; // per finished unit
  unitCost: number;
  currency: string;
  componentDutyRatePercentage: number;
  customsStatus: FtzCustomsStatus;
  privilegedLockedDutyRatePercentage?: number;
  scrapRatePercentage: number; // e.g. 5.0 for 5% loss in production
  originCountry: string;
}

export interface FinishedGoodBom {
  productId: string;
  productName: string;
  hsCode: string;
  finishedProductDutyRatePercentage: number;
  productionBatchUnits: number;
  components: BomComponentItem[];
  directExportPercentage: number; // 0 to 100
  domesticConsumptionPercentage: number; // 0 to 100
  averageInventoryDwellDays: number;
  annualWaccPercentage: number; // e.g. 6.5% for cost of capital
}

export interface ComponentOptimizationDetail {
  componentId: string;
  description: string;
  hsCode: string;
  customsStatus: FtzCustomsStatus;
  optimalRecommendedStatus: FtzCustomsStatus;
  totalComponentValue: number;
  rawDutyWithoutFtz: number;
  effectiveFtzDuty: number;
  scrapDutyEliminated: number;
  reExportDutyEliminated: number;
  netDutySavings: number;
  statusRationale: string;
}

export interface InvertedTariffEvaluation {
  productId: string;
  productName: string;
  productionBatchUnits: number;
  totalBatchComponentsValue: number;
  totalDutyWithoutFtz: number;
  totalDutyWithFtzOptimized: number;
  invertedTariffSavings: number;
  scrapDutyEliminated: number;
  reExportDutyEliminated: number;
  dutyDeferralCashBenefitNpv: number;
  totalNetFtzBenefit: number;
  componentDetails: ComponentOptimizationDetail[];
  executiveSummary: string;
  currency: string;
}

export interface WeeklyEntryMpfInput {
  annualShipmentCount: number; // e.g. 520 (2 shipments/day)
  averageShipmentValue: number;
  mpfAdValoremRatePercentage: number; // standard US MPF rate: 0.3464%
  mpfMinPerEntry: number; // e.g. $31.67
  mpfMaxPerEntry: number; // e.g. $614.35
  customsBrokerFilingFeePerEntry: number; // e.g. $125
}

export interface WeeklyEntryMpfResult {
  annualShipmentCount: number;
  dailyEntriesAnnualCount: number;
  weeklyEntriesAnnualCount: number; // 52
  dailyFilingMpfCost: number;
  weeklyConsolidatedMpfCost: number;
  annualMpfSavings: number;
  dailyBrokerageFilingCost: number;
  weeklyBrokerageFilingCost: number;
  annualBrokerageSavings: number;
  totalAnnualAdministrativeSavings: number;
  statutoryLegalBasis: string;
}

export interface FtzDossierParams {
  bomEvaluation?: InvertedTariffEvaluation;
  mpfResult?: WeeklyEntryMpfResult;
  companyName: string;
  ftzZoneNumber: string;
  customsAuthorityCode: string; // "US_CBP" or "EU_CUSTOMS"
  authorizedOfficer: string;
  dossierReference: string;
}

export interface FtzDossier {
  dossierReference: string;
  generatedAt: string;
  companyName: string;
  ftzZoneNumber: string;
  customsAuthorityCode: string;
  filingTitle: string;
  executiveSummary: string;
  statutoryCitations: string[];
  totalFinancialImpact: {
    currency: string;
    invertedTariffSavings: number;
    scrapSavings: number;
    reExportSavings: number;
    mpfAdministrativeSavings: number;
    totalNetBenefit: number;
  };
  xmlDeclarationEnvelope: string;
  auditTrailHash: string;
}

// ============================================================================
// 2. HELPER FUNCTIONS
// ============================================================================

function roundCents(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

function computeHash(payload: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return "FTZ-" + (hash >>> 0).toString(16).toUpperCase().padStart(8, "0");
}

// ============================================================================
// 3. INVERTED TARIFF & SCRAP ELIMINATION ENGINE
// ============================================================================

/**
 * Evaluates Bill-of-Materials (BOM) transformation inside the FTZ, determining
 * inverted tariff arbitrage, scrap elimination, and recommended status elections (PF vs NPF).
 */
export function evaluateInvertedTariffArbitrage(
  bom: FinishedGoodBom,
): InvertedTariffEvaluation {
  const batchSize = Math.max(1, bom.productionBatchUnits);
  const finishedGoodRate = Math.max(0, bom.finishedProductDutyRatePercentage);
  const domesticRatio =
    Math.max(0, Math.min(100, bom.domesticConsumptionPercentage)) / 100;
  const exportRatio =
    Math.max(0, Math.min(100, bom.directExportPercentage)) / 100;

  const componentDetails: ComponentOptimizationDetail[] = [];

  let totalBatchComponentsValue = 0;
  let totalDutyWithoutFtz = 0;
  let totalDutyWithFtzOptimized = 0;
  let totalScrapEliminated = 0;
  let totalReExportEliminated = 0;
  let totalInvertedTariffSavings = 0;

  const currency = bom.components[0]?.currency ?? "USD";

  for (const comp of bom.components) {
    const totalCompValue = roundCents(
      comp.quantityRequired * batchSize * comp.unitCost,
    );
    totalBatchComponentsValue += totalCompValue;

    // Domestic components incur 0 duty in all scenarios
    if (comp.customsStatus === "DOMESTIC") {
      componentDetails.push({
        componentId: comp.componentId,
        description: comp.description,
        hsCode: comp.hsCode,
        customsStatus: "DOMESTIC",
        optimalRecommendedStatus: "DOMESTIC",
        totalComponentValue: totalCompValue,
        rawDutyWithoutFtz: 0,
        effectiveFtzDuty: 0,
        scrapDutyEliminated: 0,
        reExportDutyEliminated: 0,
        netDutySavings: 0,
        statusRationale:
          "Domestic status (D): Originates in customs territory. Zero duty applies.",
      });
      continue;
    }

    // Standard raw duty outside FTZ (paid 100% on entry without scrap or export relief)
    const rawDutyRate = comp.componentDutyRatePercentage;
    const rawDuty = roundCents((totalCompValue * rawDutyRate) / 100);
    totalDutyWithoutFtz += rawDuty;

    // Scrap yield loss calculation
    const scrapFraction =
      Math.max(0, Math.min(100, comp.scrapRatePercentage)) / 100;
    const usableFraction = 1 - scrapFraction;

    // Inside FTZ:
    // 1. Scrap portion destroyed in zone pays 0 duty
    const scrapDutyAvoided = roundCents(
      (totalCompValue * scrapFraction * rawDutyRate) / 100,
    );
    totalScrapEliminated += scrapDutyAvoided;

    // 2. Exported portion of finished good pays 0 import duty
    const exportDutyAvoided = roundCents(
      (totalCompValue * usableFraction * exportRatio * rawDutyRate) / 100,
    );
    totalReExportEliminated += exportDutyAvoided;

    // 3. For the domestic consumption portion, compare PF vs NPF:
    // PF rate = locked component rate
    // NPF rate = finished product rate
    const pfRate = comp.privilegedLockedDutyRatePercentage ?? rawDutyRate;
    const npfRate = finishedGoodRate;

    let optimalStatus: FtzCustomsStatus = "NON_PRIVILEGED_FOREIGN";
    let effectiveDutyRate = npfRate;
    let rationale = "";

    if (rawDutyRate > finishedGoodRate) {
      // Inverted tariff exists: finished good rate is lower than component rate!
      optimalStatus = "NON_PRIVILEGED_FOREIGN";
      effectiveDutyRate = npfRate;
      rationale =
        "Inverted Tariff Benefit: Component rate (" +
        rawDutyRate +
        "%) > Finished Good rate (" +
        finishedGoodRate +
        "%). Elect Non-Privileged Foreign (NPF) to pay lower rate on domestic entry.";
    } else {
      // Component rate is lower than or equal to finished good rate
      optimalStatus = "PRIVILEGED_FOREIGN";
      effectiveDutyRate = pfRate;
      rationale =
        "Privileged Foreign (PF) Benefit: Component rate (" +
        pfRate +
        "%) <= Finished Good rate (" +
        finishedGoodRate +
        "%). Elect PF to preserve lower component rate and avoid higher finished product tariff.";
    }

    // Actual duty paid under FTZ for domestic entry
    const effectiveDomesticDuty = roundCents(
      (totalCompValue * usableFraction * domesticRatio * effectiveDutyRate) /
        100,
    );
    totalDutyWithFtzOptimized += effectiveDomesticDuty;

    // Duty savings from inverted tariff on the domestic portion
    const dutyIfPaidAsRawOnDomestic = roundCents(
      (totalCompValue * usableFraction * domesticRatio * rawDutyRate) / 100,
    );
    const invertedSavingsOnComponent = roundCents(
      Math.max(0, dutyIfPaidAsRawOnDomestic - effectiveDomesticDuty),
    );
    totalInvertedTariffSavings += invertedSavingsOnComponent;

    const netSavings = roundCents(rawDuty - effectiveDomesticDuty);

    componentDetails.push({
      componentId: comp.componentId,
      description: comp.description,
      hsCode: comp.hsCode,
      customsStatus: comp.customsStatus,
      optimalRecommendedStatus: optimalStatus,
      totalComponentValue: totalCompValue,
      rawDutyWithoutFtz: rawDuty,
      effectiveFtzDuty: effectiveDomesticDuty,
      scrapDutyEliminated: scrapDutyAvoided,
      reExportDutyEliminated: exportDutyAvoided,
      netDutySavings: netSavings,
      statusRationale: rationale,
    });
  }

  // Duty Deferral NPV calculation
  // Deferral benefit = (Duty Amount deferred) * (Annual WACC * dwell days / 365)
  const dwellDays = Math.max(1, bom.averageInventoryDwellDays);
  const wacc = Math.max(0, bom.annualWaccPercentage) / 100;
  const dutyDeferralCashBenefitNpv = roundCents(
    totalDutyWithFtzOptimized * (wacc * (dwellDays / 365)),
  );

  totalBatchComponentsValue = roundCents(totalBatchComponentsValue);
  totalDutyWithoutFtz = roundCents(totalDutyWithoutFtz);
  totalDutyWithFtzOptimized = roundCents(totalDutyWithFtzOptimized);
  totalInvertedTariffSavings = roundCents(totalInvertedTariffSavings);
  totalScrapEliminated = roundCents(totalScrapEliminated);
  totalReExportEliminated = roundCents(totalReExportEliminated);

  const totalNetFtzBenefit = roundCents(
    totalInvertedTariffSavings +
      totalScrapEliminated +
      totalReExportEliminated +
      dutyDeferralCashBenefitNpv,
  );

  const executiveSummary =
    "FTZ manufacturing optimization for " +
    bom.productName +
    " (Batch: " +
    batchSize +
    " units). Without FTZ, customs duties on raw imported components total " +
    totalDutyWithoutFtz.toLocaleString() +
    " " +
    currency +
    ". Operating inside FTZ reduces duty liabilities to " +
    totalDutyWithFtzOptimized.toLocaleString() +
    " " +
    currency +
    ", generating " +
    totalNetFtzBenefit.toLocaleString() +
    " " +
    currency +
    " in total financial benefits (" +
    totalInvertedTariffSavings.toLocaleString() +
    " inverted tariff relief, " +
    totalScrapEliminated.toLocaleString() +
    " scrap elimination, and " +
    totalReExportEliminated.toLocaleString() +
    " export relief).";

  return {
    productId: bom.productId,
    productName: bom.productName,
    productionBatchUnits: batchSize,
    totalBatchComponentsValue,
    totalDutyWithoutFtz,
    totalDutyWithFtzOptimized,
    invertedTariffSavings: totalInvertedTariffSavings,
    scrapDutyEliminated: totalScrapEliminated,
    reExportDutyEliminated: totalReExportEliminated,
    dutyDeferralCashBenefitNpv,
    totalNetFtzBenefit,
    componentDetails,
    executiveSummary,
    currency,
  };
}

// ============================================================================
// 4. WEEKLY ENTRY MPF CONSOLIDATION CALCULATOR
// ============================================================================

/**
 * Calculates Merchandise Processing Fee (MPF) and customs brokerage savings
 * under weekly entry consolidation (19 U.S.C. § 1484 / 19 CFR § 146.63).
 */
export function calculateWeeklyEntryMpfSavings(
  input: WeeklyEntryMpfInput,
): WeeklyEntryMpfResult {
  const annualShipments = Math.max(1, input.annualShipmentCount);
  const avgVal = Math.max(0, input.averageShipmentValue);
  const mpfRate = input.mpfAdValoremRatePercentage / 100;
  const minMpf = input.mpfMinPerEntry;
  const maxMpf = input.mpfMaxPerEntry;
  const brokerFee = input.customsBrokerFilingFeePerEntry;

  // Daily / Individual Entry calculations
  let singleEntryMpf = avgVal * mpfRate;
  if (singleEntryMpf < minMpf) singleEntryMpf = minMpf;
  if (singleEntryMpf > maxMpf) singleEntryMpf = maxMpf;

  const dailyFilingMpfCost = roundCents(singleEntryMpf * annualShipments);
  const dailyBrokerageFilingCost = roundCents(brokerFee * annualShipments);

  // Weekly Consolidated Entry calculations (52 entries per year)
  const weeklyEntriesCount = 52;
  const weeklyAvgValue = (avgVal * annualShipments) / weeklyEntriesCount;

  let singleWeeklyMpf = weeklyAvgValue * mpfRate;
  if (singleWeeklyMpf < minMpf) singleWeeklyMpf = minMpf;
  if (singleWeeklyMpf > maxMpf) singleWeeklyMpf = maxMpf;

  const weeklyConsolidatedMpfCost = roundCents(
    singleWeeklyMpf * weeklyEntriesCount,
  );
  const weeklyBrokerageFilingCost = roundCents(brokerFee * weeklyEntriesCount);

  const annualMpfSavings = roundCents(
    Math.max(0, dailyFilingMpfCost - weeklyConsolidatedMpfCost),
  );
  const annualBrokerageSavings = roundCents(
    Math.max(0, dailyBrokerageFilingCost - weeklyBrokerageFilingCost),
  );
  const totalAnnualAdministrativeSavings = roundCents(
    annualMpfSavings + annualBrokerageSavings,
  );

  return {
    annualShipmentCount: annualShipments,
    dailyEntriesAnnualCount: annualShipments,
    weeklyEntriesAnnualCount: weeklyEntriesCount,
    dailyFilingMpfCost,
    weeklyConsolidatedMpfCost,
    annualMpfSavings,
    dailyBrokerageFilingCost,
    weeklyBrokerageFilingCost,
    annualBrokerageSavings,
    totalAnnualAdministrativeSavings,
    statutoryLegalBasis:
      "19 U.S.C. § 1484 / 19 CFR § 146.63 (Weekly Entry Procedure for FTZ Manufacturing/Distribution)",
  };
}

// ============================================================================
// 5. REGULATORY DOSSIER SYNTHESIZER
// ============================================================================

/**
 * Synthesizes a formal FTZ compliance audit dossier and XML filing envelope.
 */
export function synthesizeFtzOptimizationDossier(
  params: FtzDossierParams,
): FtzDossier {
  const now = new Date().toISOString();
  const bom = params.bomEvaluation;
  const mpf = params.mpfResult;

  const citations: string[] = [
    "Foreign-Trade Zones Act of 1934 (19 U.S.C. § 81a-81u)",
    "19 CFR Part 146 (Foreign-Trade Zones Regulations)",
    "19 U.S.C. § 1484 (Consolidated Weekly Entry Procedures)",
    "Customs and Border Protection (CBP) Form 214 & Form 7501 Directives",
  ];

  if (params.customsAuthorityCode.startsWith("EU")) {
    citations.push(
      "Regulation (EU) No 952/2013 (UCC Arts 240-249 Free Zones & Customs Warehousing)",
    );
    citations.push(
      "Commission Implementing Regulation (EU) 2015/2447 (UCC IA)",
    );
  }

  const currency = bom?.currency ?? "USD";
  const invertedSavings = bom?.invertedTariffSavings ?? 0;
  const scrapSavings = bom?.scrapDutyEliminated ?? 0;
  const exportSavings = bom?.reExportDutyEliminated ?? 0;
  const mpfSavings = mpf?.totalAnnualAdministrativeSavings ?? 0;
  const totalNet = roundCents((bom?.totalNetFtzBenefit ?? 0) + mpfSavings);

  const filingTitle =
    "FTZ Inventory Status & Inverted Tariff Optimization Dossier (Zone " +
    params.ftzZoneNumber +
    ")";

  const executiveSummary =
    "Sovereign Foreign-Trade Zone optimization for " +
    params.companyName +
    " in Zone " +
    params.ftzZoneNumber +
    ". Establishes a total annual financial advantage of " +
    totalNet.toLocaleString() +
    " " +
    currency +
    " combining Bill-of-Materials inverted tariff relief, scrap elimination, and 19 U.S.C. § 1484 weekly entry consolidation.";

  // Build structured XML envelope
  const xmlBuilder: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<FtzOptimizationDossier xmlns="urn:wco:customs:ftz:dossier:1.0">',
    "  <Header>",
    "    <Reference>" + params.dossierReference + "</Reference>",
    "    <Timestamp>" + now + "</Timestamp>",
    "    <FtzZoneNumber>" + params.ftzZoneNumber + "</FtzZoneNumber>",
    "    <Authority>" + params.customsAuthorityCode + "</Authority>",
    "    <ApplicantCompany>" + params.companyName + "</ApplicantCompany>",
    "    <Officer>" + params.authorizedOfficer + "</Officer>",
    "  </Header>",
  ];

  if (bom) {
    xmlBuilder.push("  <ManufacturingBOM>");
    xmlBuilder.push("    <ProductId>" + bom.productId + "</ProductId>");
    xmlBuilder.push("    <ProductName>" + bom.productName + "</ProductName>");
    xmlBuilder.push(
      "    <BatchUnits>" + bom.productionBatchUnits + "</BatchUnits>",
    );
    xmlBuilder.push(
      '    <ComponentsValue currency="' +
        currency +
        '">' +
        bom.totalBatchComponentsValue +
        "</ComponentsValue>",
    );
    xmlBuilder.push(
      '    <ComponentAllocations count="' + bom.componentDetails.length + '">',
    );
    for (const c of bom.componentDetails) {
      xmlBuilder.push("      <Component>");
      xmlBuilder.push("        <Id>" + c.componentId + "</Id>");
      xmlBuilder.push("        <HSCode>" + c.hsCode + "</HSCode>");
      xmlBuilder.push("        <Status>" + c.customsStatus + "</Status>");
      xmlBuilder.push(
        "        <RecommendedStatus>" +
          c.optimalRecommendedStatus +
          "</RecommendedStatus>",
      );
      xmlBuilder.push(
        "        <DutySavings>" + c.netDutySavings + "</DutySavings>",
      );
      xmlBuilder.push("      </Component>");
    }
    xmlBuilder.push("    </ComponentAllocations>");
    xmlBuilder.push("  </ManufacturingBOM>");
  }

  if (mpf) {
    xmlBuilder.push("  <WeeklyEntryConsolidation>");
    xmlBuilder.push(
      "    <AnnualShipments>" + mpf.annualShipmentCount + "</AnnualShipments>",
    );
    xmlBuilder.push(
      "    <MpfSavings>" + mpf.annualMpfSavings + "</MpfSavings>",
    );
    xmlBuilder.push(
      "    <BrokerageSavings>" +
        mpf.annualBrokerageSavings +
        "</BrokerageSavings>",
    );
    xmlBuilder.push("  </WeeklyEntryConsolidation>");
  }

  xmlBuilder.push("</FtzOptimizationDossier>");
  const xmlDeclarationEnvelope = xmlBuilder.join("\n");
  const auditTrailHash = computeHash(
    params.dossierReference + now + totalNet + params.ftzZoneNumber,
  );

  return {
    dossierReference: params.dossierReference,
    generatedAt: now,
    companyName: params.companyName,
    ftzZoneNumber: params.ftzZoneNumber,
    customsAuthorityCode: params.customsAuthorityCode,
    filingTitle,
    executiveSummary,
    statutoryCitations: citations,
    totalFinancialImpact: {
      currency,
      invertedTariffSavings: invertedSavings,
      scrapSavings,
      reExportSavings: exportSavings,
      mpfAdministrativeSavings: mpfSavings,
      totalNetBenefit: totalNet,
    },
    xmlDeclarationEnvelope,
    auditTrailHash,
  };
}
